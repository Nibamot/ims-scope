/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import assert from "node:assert";
import path from "node:path";
import { createInterface } from "node:readline";
import { CoreV1Api, Watch } from "@kubernetes/client-node";
import { once } from "es-toolkit";
import { get } from "es-toolkit/compat";
import { v4 as uuid } from "uuid";
import { isPodSniffExpired, podSniffPods, podSniffTargetName } from "../../../common/terminal/pod-sniff";
import { ShellOpenError, ShellSession } from "../shell-session";
import { describeError, fatalWaitingReasons } from "../temp-shell-session/temp-shell-session";
import { maxPcapBufferBytes, PcapBuffer } from "./pcap-buffer";
import { PodSniffCapture } from "./pod-sniff-capture";
import { buildTsharkArgs, TrafficDecoder } from "./traffic-decoder";
import { TrafficMerger } from "./traffic-merger";
import type { ChildProcess } from "node:child_process";

import type { KubeConfig, V1EphemeralContainer, V1Pod } from "@kubernetes/client-node";
import type { SaveDialogOptions, SaveDialogReturnValue } from "electron";

import type { Cluster } from "../../../common/cluster/cluster";
import type { RemovePath } from "../../../common/fs/remove.injectable";
import type { WriteFile } from "../../../common/fs/write-file.injectable";
import type { PodSniffSpec } from "../../../common/terminal/pod-sniff";
import type { TrafficCommand } from "../../../common/terminal/pod-traffic";
import type { Spawn } from "../../child-process/spawn.injectable";
import type { LoadProxyKubeconfig } from "../../cluster/load-proxy-kubeconfig.injectable";
import type { Kubectl } from "../../kubectl/kubectl";
import type { ShellSessionArgs, ShellSessionDependencies } from "../shell-session";
import type { RunningPodSniffs } from "./running-pod-sniffs.injectable";

export interface PodSniffSessionArgs extends ShellSessionArgs {
  cluster: Cluster;
  kubectl: Kubectl;
  spec: PodSniffSpec;
}

export interface PodSniffSessionDependencies extends ShellSessionDependencies {
  loadProxyKubeconfig: LoadProxyKubeconfig;
  spawn: Spawn;
  platform: NodeJS.Platform;
  runningPodSniffs: RunningPodSniffs;
  showSaveDialog: (options: SaveDialogOptions) => Promise<SaveDialogReturnValue>;
  writeFile: WriteFile;
  removePath: RemovePath;
  /** Where a capture opened in Wireshark from the Traffic tab is written. */
  directoryForTemp: string;
}

/** How often decoded traffic is sent to the Traffic tab, in ms. */
const trafficFlushIntervalMs = 250;

const containerStartTimeoutMs = 5 * 60 * 1000;

/**
 * Where tcpdump's process id is kept inside the capture container, so that a
 * stopped capture can end it at once instead of when it next writes a packet.
 */
const pidFile = "/tmp/ims-scope-sniff.pid";

/**
 * Starts tcpdump with the arguments that follow, after noting its pid. The
 * arguments (the filter among them) reach tcpdump as "$@", never through the
 * shell's parser, so they cannot inject commands.
 */
const tcpdumpLauncher = `echo $$ > ${pidFile}; exec tcpdump "$@"`;

/**
 * The main process of the capture container: a shell that waits out the
 * capture's duration, given as its first argument. A bare `sleep` would be
 * PID 1 of the container, which ignores every signal it has no handler for,
 * even from Stop; the trap gives the shell one, so Stop can end it at once.
 */
export const sniffContainerScript = 'trap "exit 0" HUP TERM; sleep "$1" & wait';

/**
 * @param now the time the container is added: it lives until the capture's end
 * time, not for its whole duration from then on
 */
export function buildSniffContainer(name: string, spec: PodSniffSpec, now = Date.now()): V1EphemeralContainer {
  const lifetimeSeconds = Math.max(1, Math.ceil((spec.expiresAt - now) / 1000));

  return {
    name,
    image: spec.image,
    // The container lives exactly as long as the capture may: tcpdump runs in
    // it through exec, and goes when the container does.
    command: ["sh", "-c", sniffContainerScript, "ims-sniff", String(lifetimeSeconds)],
    // tcpdump needs root (and the runtime's default NET_RAW capability) even
    // when the pod's own containers run as another user. No capability is
    // added, so the Pod Security "baseline" level still admits it.
    securityContext: {
      runAsUser: 0,
      runAsNonRoot: false,
    },
  };
}

export function buildTcpdumpArgs(spec: PodSniffSpec): string[] {
  return [
    "-U", // write each packet out at once, for a live view
    "-w",
    "-", // pcap, on stdout
    "-i",
    spec.interface,
    ...(spec.packetLimit !== undefined ? ["-c", String(spec.packetLimit)] : []),
    ...(spec.filter ? [spec.filter] : []),
  ];
}

/**
 * Wireshark's arguments: read the capture from stdin and start at once, with
 * the pod in the window title so that several captures can be told apart. The
 * title is a preference set for this run only, and leaves the saved ones alone.
 */
export function buildWiresharkArgs(spec: PodSniffSpec): string[] {
  const iface = spec.interface === "any" ? "" : ` (${spec.interface})`;
  // "%" starts a placeholder in Wireshark's custom titles.
  const title = `${spec.namespace}/${spec.pod}${iface}`.replaceAll("%", "");

  return ["-k", "-i", "-", "-o", `gui.window_title:${title}`];
}

/**
 * The likely places of Wireshark's executable, most likely first.
 */
export function wiresharkCandidates(platform: NodeJS.Platform, searchPath: string | undefined): string[] {
  const onPath = (name: string) =>
    (searchPath ?? "")
      .split(platform === "win32" ? ";" : ":")
      .filter(Boolean)
      .map((dir) => (platform === "win32" ? path.win32 : path.posix).join(dir, name));

  switch (platform) {
    case "darwin":
      return ["/Applications/Wireshark.app/Contents/MacOS/Wireshark", ...onPath("wireshark")];
    case "win32":
      return ["C:\\Program Files\\Wireshark\\Wireshark.exe", ...onPath("Wireshark.exe")];
    default:
      return [...onPath("wireshark"), "/usr/bin/wireshark", "/usr/local/bin/wireshark"];
  }
}

/** The command-line tools that come with Wireshark and that a capture uses. */
export type WiresharkTool = "tshark" | "mergecap";

/**
 * The likely places of one of Wireshark's command-line tools, most likely
 * first. Next to a Wireshark path the user gave, when there is one.
 */
export function wiresharkToolCandidates(
  tool: WiresharkTool,
  platform: NodeJS.Platform,
  searchPath: string | undefined,
  wiresharkPath?: string,
): string[] {
  const paths = platform === "win32" ? path.win32 : path.posix;
  const name = platform === "win32" ? `${tool}.exe` : tool;

  if (wiresharkPath) {
    return [paths.join(paths.dirname(wiresharkPath), name)];
  }

  const onPath = (searchPath ?? "")
    .split(platform === "win32" ? ";" : ":")
    .filter(Boolean)
    .map((dir) => paths.join(dir, name));

  switch (platform) {
    case "darwin":
      return [`/Applications/Wireshark.app/Contents/MacOS/${name}`, ...onPath];
    case "win32":
      return [`C:\\Program Files\\Wireshark\\${name}`, ...onPath];
    default:
      return [...onPath, `/usr/bin/${name}`, `/usr/local/bin/${name}`];
  }
}

/**
 * The likely places of tshark, which comes with Wireshark, most likely first.
 */
export const tsharkCandidates = (platform: NodeJS.Platform, searchPath: string | undefined, wiresharkPath?: string) =>
  wiresharkToolCandidates("tshark", platform, searchPath, wiresharkPath);

/**
 * A name for a saved capture: the pod (or workload) and when it was saved,
 * such as `api-7d9f8-abcde-2026-12-19T10-15-00.pcap`.
 */
export function pcapFileName(name: string, now = new Date(), extension = "pcap"): string {
  return `${name}-${now.toISOString().slice(0, 19).replaceAll(":", "-")}.${extension}`;
}

/**
 * How a capture's packets kept for saving are shared out among its pods: the
 * same in all, however many pods there are.
 */
export const pcapBytesPerPod = (pods: number) => Math.floor(maxPcapBufferBytes / Math.max(1, pods));

/**
 * The capture container's state mapped to what the user should see.
 */
export function classifySniffContainer(
  pod: V1Pod,
  containerName: string,
): { state: "ready" } | { state: "failed"; reason: string } | undefined {
  const status = pod.status?.ephemeralContainerStatuses?.find((container) => container.name === containerName);
  const state = status?.state;

  if (state?.running) {
    return { state: "ready" };
  }

  if (state?.terminated) {
    const { reason, exitCode, message } = state.terminated;

    return { state: "failed", reason: message || `${reason ?? "terminated"} (exit code ${exitCode})` };
  }

  if (state?.waiting?.reason && fatalWaitingReasons.has(state.waiting.reason)) {
    return {
      state: "failed",
      reason: `${state.waiting.reason}: ${state.waiting.message ?? "the container cannot be started"}`,
    };
  }

  return undefined;
}

export class PodSniffSession extends ShellSession {
  ShellType = "pod-sniff";

  protected readonly containerName = `ims-sniff-${uuid().slice(0, 8)}`;
  protected readonly spec: PodSniffSpec;
  protected readonly cwd: string | undefined = undefined;

  constructor(
    protected readonly dependencies: PodSniffSessionDependencies,
    { spec, ...args }: PodSniffSessionArgs,
  ) {
    super(dependencies, args);
    this.spec = spec;
  }

  /**
   * @param searchPath the user's shell PATH: an app started from the Dock or
   * the Start menu has a much shorter one of its own
   */
  protected async findFile(candidates: string[]): Promise<string | undefined> {
    for (const candidate of candidates) {
      try {
        if ((await this.dependencies.stat(candidate)).isFile()) {
          return candidate;
        }
      } catch {
        // not there: try the next one
      }
    }

    return undefined;
  }

  protected async findWireshark(searchPath: string | undefined): Promise<string> {
    const { platform } = this.dependencies;
    const candidates = this.spec.wiresharkPath ? [this.spec.wiresharkPath] : wiresharkCandidates(platform, searchPath);
    const found = await this.findFile(candidates);

    if (found) {
      return found;
    }

    if (this.spec.wiresharkPath) {
      throw new Error(`Wireshark was not found at ${this.spec.wiresharkPath}`);
    }

    const hint = platform === "darwin" ? " (for example with: brew install --cask wireshark)" : "";

    throw new Error(`Wireshark was not found. Install it${hint}, or set its path in the capture dialog.`);
  }

  protected async findWiresharkTool(tool: WiresharkTool, searchPath: string | undefined): Promise<string> {
    const { platform } = this.dependencies;
    const found = await this.findFile(wiresharkToolCandidates(tool, platform, searchPath, this.spec.wiresharkPath));

    if (found) {
      return found;
    }

    if (this.spec.wiresharkPath) {
      throw new Error(`${tool} was not found next to ${this.spec.wiresharkPath}`);
    }

    const hint =
      platform === "darwin"
        ? " Install Wireshark (for example with: brew install --cask wireshark)"
        : platform === "win32"
          ? " Install Wireshark"
          : " Install it (for example with: sudo apt install tshark)";

    throw new Error(
      `${tool}, which comes with Wireshark, was not found.${hint}, or set Wireshark's path in the capture dialog.`,
    );
  }

  public async open() {
    const { kubectl } = this;
    const { namespace } = this.spec;
    const pods = podSniffPods(this.spec);
    const target = `${namespace}/${podSniffTargetName(this.spec)}`;

    assert(kubectl, "A capture session always has a kubectl");

    const { runningPodSniffs, logger } = this.dependencies;
    const existing = runningPodSniffs.get(this.terminalId);

    // The tab's connection dropped (say, the computer slept) and the renderer
    // reconnected: show the capture it already has rather than start another.
    if (existing) {
      logger.info(`[POD-SNIFF]: reattaching the tab ${this.terminalId} to the capture of ${target}`);
      existing.attach(this.websocket);
      existing.greet();

      return;
    }

    if (isPodSniffExpired(this.spec)) {
      throw new ShellOpenError("capture ended", {
        cause: new Error("This capture has ended. Start a new one from the pod's menu."),
      });
    }

    const capture: PodSniffCapture = new PodSniffCapture({
      logger,
      target,
      expiresAt: this.spec.expiresAt,
      forget: () => {
        if (runningPodSniffs.get(this.terminalId) === capture) {
          runningPodSniffs.delete(this.terminalId);
        }
      },
      clusterDisconnected: () => this.cluster?.disconnected.get() ?? false,
    });

    runningPodSniffs.set(this.terminalId, capture);
    capture.attach(this.websocket);

    let viewer: string;
    let env: Partial<Record<string, string>>;
    let started: string[];
    let failures: string[] = [];

    try {
      // Before touching the pods, so that a missing Wireshark leaves nothing
      // behind in them.
      env = await this.getCachedShellEnv();
      viewer =
        this.spec.viewer === "app"
          ? await this.findWiresharkTool("tshark", env.PATH)
          : await this.findWireshark(env.PATH);

      const proxyKubeconfig = await this.dependencies.loadProxyKubeconfig();
      const coreApi = proxyKubeconfig.makeApiClient(CoreV1Api);

      if (pods.length === 1) {
        this.status.info(`Adding capture container ${this.containerName} to pod ${namespace}/${pods[0]} ...`);
        await this.addSniffContainer(coreApi, pods[0]);

        this.status.info(`Waiting for the capture container (image ${this.spec.image}) ...`);
        await this.waitForRunningContainer(proxyKubeconfig, pods[0]);
        started = pods;
      } else {
        this.status.info(`Adding capture container ${this.containerName} to the ${pods.length} pods of ${target} ...`);

        // A pod that cannot be captured (it went away, say) leaves the others
        // to be.
        const results = await Promise.allSettled(
          pods.map(async (pod) => {
            await this.addSniffContainer(coreApi, pod);
            await this.waitForRunningContainer(proxyKubeconfig, pod);
          }),
        );

        started = pods.filter((_, index) => results[index].status === "fulfilled");
        failures = results.flatMap((result, index) =>
          result.status === "rejected" ? [`Not capturing pod ${pods[index]}: ${describeError(result.reason)}`] : [],
        );

        if (started.length === 0) {
          throw new Error(`No pod of ${target} could be captured. ${failures.join(" ")}`);
        }
      }
    } catch (error) {
      const cause = new Error(describeError(error));

      capture.failedToStart(cause.message, this.websocket);
      throw new ShellOpenError("failed to start the capture", { cause });
    }

    const kubectlPath = await kubectl.getPath();

    if (this.spec.viewer === "app") {
      this.startAppCapture(capture, kubectlPath, viewer, env, started, failures);
    } else {
      this.startCapture(capture, kubectlPath, viewer, env);
    }
  }

  protected async addSniffContainer(coreApi: CoreV1Api, name: string) {
    const { namespace } = this.spec;
    const container = buildSniffContainer(this.containerName, this.spec);

    // Replacing the subresource needs the pod's current version: retry when
    // something else changed the pod in between.
    for (let attempt = 1; ; attempt++) {
      const pod = await coreApi.readNamespacedPod({ name, namespace });

      pod.spec ??= { containers: [] };
      pod.spec.ephemeralContainers = [...(pod.spec.ephemeralContainers ?? []), container];

      try {
        await coreApi.replaceNamespacedPodEphemeralcontainers({ name, namespace, body: pod });

        return;
      } catch (error) {
        if (get(error, "code") !== 409 || attempt >= 3) {
          throw error;
        }
      }
    }
  }

  protected waitForRunningContainer(kc: KubeConfig, podName: string): Promise<void> {
    const { namespace } = this.spec;

    return new Promise((resolve, reject) => {
      let abort: (() => void) | undefined;

      const timeout = setTimeout(() => {
        abort?.();
        reject(new Error("Timed out waiting for the capture container to start"));
      }, containerStartTimeoutMs);

      const settle = (fn: () => void) => {
        clearTimeout(timeout);
        abort?.();
        fn();
      };

      new Watch(kc)
        .watch(
          `/api/v1/namespaces/${namespace}/pods`,
          { fieldSelector: `metadata.name=${podName}` },
          (type, pod: V1Pod) => {
            if (type === "DELETED") {
              return settle(() => reject(new Error(`Pod ${namespace}/${podName} was deleted`)));
            }

            const result = classifySniffContainer(pod, this.containerName);

            if (result?.state === "ready") {
              return settle(resolve);
            }

            if (result?.state === "failed") {
              return settle(() => reject(new Error(result.reason)));
            }
          },
          (error) => settle(() => reject(error ?? new Error("The watch for the capture container ended early"))),
        )
        .then((request) => {
          abort = () => request.abort();
        })
        .catch((error) => settle(() => reject(error)));
    });
  }

  protected startCapture(
    capture: PodSniffCapture,
    kubectlPath: string,
    wiresharkPath: string,
    env: Partial<Record<string, string>>,
  ) {
    const { spawn, logger } = this.dependencies;
    const { namespace, pod } = this.spec;
    const execArgs = ["exec", "-n", namespace, pod, "-c", this.containerName, "--"];
    let stopping = false;
    let tcpdump: ChildProcess | undefined;

    // Ends tcpdump inside the pod now, rather than when it next writes a
    // packet into the closed stream. Best effort: the container's own time
    // limit ends it in any case.
    const stopRemote = () => {
      spawn(kubectlPath, [...execArgs, "sh", "-c", `kill "$(cat ${pidFile})" 2>/dev/null`], {
        env,
        stdio: "ignore",
      }).on("error", () => {});
    };

    const stop = once((reason: string) => {
      stopping = true;
      logger.info(`[POD-SNIFF]: stopping the capture of ${namespace}/${pod}: ${reason}`);

      if (tcpdump?.exitCode === null) {
        tcpdump.kill();
        stopRemote();
      }
    });

    // The tab was closed while the container started.
    if (!capture.start(stop)) {
      return;
    }

    const print = (line: string) => capture.print(line);

    print(
      `Capturing the traffic of pod ${namespace}/${pod}` +
        `${this.spec.filter ? ` matching "${this.spec.filter}"` : ""} on interface ${this.spec.interface}` +
        ` for up to ${this.spec.durationMinutes} minutes.`,
    );
    print("The packets open in Wireshark. Close this tab or press Ctrl+C to stop.");
    print("");

    const viewer: ChildProcess = spawn(wiresharkPath, buildWiresharkArgs(this.spec), {
      stdio: ["pipe", "ignore", "ignore"],
    });
    const child: ChildProcess = spawn(
      kubectlPath,
      [...execArgs, "sh", "-c", tcpdumpLauncher, "ims-scope-sniff", ...buildTcpdumpArgs(this.spec)],
      { env, stdio: ["ignore", "pipe", "pipe"] },
    );

    tcpdump = child;

    // Wireshark keeps the packets it got: only its input ends.
    viewer.stdin?.on("error", () => {});
    child.stdout?.pipe(viewer.stdin!);

    child.stderr?.on("data", (chunk: Buffer) => {
      for (const line of chunk.toString().split(/\r?\n/)) {
        if (line.trim()) {
          print(line);
        }
      }
    });

    child.on("error", (error) => {
      print(`Failed to run kubectl: ${error.message}`);
      viewer.stdin?.end();
      capture.finish(`Failed to run kubectl: ${error.message}`);
    });

    viewer.on("error", (error) => {
      print(`Failed to start Wireshark: ${error.message}`);
      stop("Wireshark failed to start");
    });

    child.on("exit", (code, signal) => {
      viewer.stdin?.end();

      const line = stopping
        ? "Capture stopped. Wireshark keeps the packets captured so far."
        : `Capture ended (${signal ?? `exit code ${code}`}). Wireshark keeps the packets captured.`;

      print("");
      print(line);
      capture.finish(line);
    });

    viewer.on("exit", () => {
      if (child.exitCode === null && !stopping) {
        print("Wireshark was closed.");
        stop("Wireshark was closed");
      }
    });

    this.dependencies.emitAppEvent({ name: this.ShellType, action: "open" });
  }

  /**
   * Like {@link startCapture}, but the packets go through tshark into the
   * app's Traffic tab, and are kept for saving or opening in Wireshark later.
   * Each pod has its own tcpdump stream and tshark; their traffic is put
   * together into one list.
   */
  protected startAppCapture(
    capture: PodSniffCapture,
    kubectlPath: string,
    tsharkPath: string,
    env: Partial<Record<string, string>>,
    pods: string[],
    failures: string[],
  ) {
    const { spawn, logger } = this.dependencies;
    const { namespace } = this.spec;
    const several = podSniffPods(this.spec).length > 1;
    const target = several
      ? `the ${pods.length} pods of ${podSniffTargetName(this.spec)}`
      : `pod ${namespace}/${pods[0]}`;
    const merger = new TrafficMerger();
    const pipelines: PodPipeline[] = pods.map((pod) => ({
      pod,
      execArgs: ["exec", "-n", namespace, pod, "-c", this.containerName, "--"],
      decoder: new TrafficDecoder(),
      packets: new PcapBuffer(pcapBytesPerPod(pods.length)),
      kubectlDone: false,
      tsharkDone: false,
    }));
    let stopping = false;

    // Ends tcpdump inside the pod now, rather than when it next writes a
    // packet into the closed stream. Best effort: the container's own time
    // limit ends it in any case.
    const stopPod = (pipeline: PodPipeline) => {
      if (pipeline.kubectl?.exitCode === null) {
        pipeline.kubectl.kill();
        spawn(kubectlPath, [...pipeline.execArgs, "sh", "-c", `kill "$(cat ${pidFile})" 2>/dev/null`], {
          env,
          stdio: "ignore",
        }).on("error", () => {});
      }
    };

    const stop = once((reason: string) => {
      stopping = true;
      logger.info(`[POD-SNIFF]: stopping the capture of ${target}: ${reason}`);
      pipelines.forEach(stopPod);
    });

    if (!capture.start(stop)) {
      return;
    }

    const print = (line: string) => capture.print(line);

    print(
      `Capturing the traffic of ${target}` +
        `${this.spec.filter ? ` matching "${this.spec.filter}"` : ""} on interface ${this.spec.interface}` +
        ` for up to ${this.spec.durationMinutes} minutes${several ? `: ${pods.join(", ")}` : ""}.`,
    );
    failures.forEach(print);
    print("Requests appear here as tshark decodes them. Stop, or close this tab, to end the capture.");

    const flush = () => {
      for (const { pod, decoder } of pipelines) {
        const { entries } = decoder.takeChanges();

        if (entries.length > 0) {
          merger.add(pod, entries);
        }
      }

      const update = merger.takeChanges();

      if (update.entries.length > 0) {
        capture.sendTraffic(update);
      }
    };
    const flushTimer = setInterval(flush, trafficFlushIntervalMs);

    let ended = false;

    capture.showTraffic({
      snapshot: () => ({ ...merger.snapshot(), ended }),
      command: (command) => {
        this.runTrafficCommand(command, pipelines, merger, capture, env).catch((error) => {
          print(`Failed to ${command.replaceAll("-", " ")}: ${describeError(error)}`);
        });
      },
    });

    // The capture is over once every pod's kubectl and tshark are: tshark
    // decodes the last packets after kubectl's output has ended.
    let captureEnd: string | undefined;

    const finishWhenDone = () => {
      if (!pipelines.every((pipeline) => pipeline.kubectlDone && pipeline.tsharkDone)) {
        return;
      }

      clearInterval(flushTimer);
      flush();
      ended = true;
      capture.sendTraffic({ entries: [], ended });

      const line = several
        ? `${stopping ? "Capture stopped." : "Capture ended."} Save the packets or open them in Wireshark from the toolbar.`
        : (captureEnd ?? "Capture ended.");

      print("");
      print(line);
      capture.finish(line);
    };

    for (const pipeline of pipelines) {
      const prefix = several ? `[${pipeline.pod}] ` : "";
      const tshark: ChildProcess = spawn(tsharkPath, buildTsharkArgs(), { stdio: ["pipe", "pipe", "pipe"] });
      const child: ChildProcess = spawn(
        kubectlPath,
        [...pipeline.execArgs, "sh", "-c", tcpdumpLauncher, "ims-scope-sniff", ...buildTcpdumpArgs(this.spec)],
        { env, stdio: ["ignore", "pipe", "pipe"] },
      );

      pipeline.kubectl = child;

      tshark.stdin?.on("error", () => {});
      child.stdout?.on("data", (chunk: Buffer) => pipeline.packets.write(chunk));
      child.stdout?.pipe(tshark.stdin!);

      if (tshark.stdout) {
        createInterface({ input: tshark.stdout, crlfDelay: Infinity }).on("line", (line) =>
          pipeline.decoder.handleLine(line),
        );
      }

      const printLines = (chunk: Buffer, skip?: RegExp) => {
        for (const line of chunk.toString().split(/\r?\n/)) {
          if (line.trim() && !skip?.test(line)) {
            print(`${prefix}${line}`);
          }
        }
      };

      child.stderr?.on("data", (chunk: Buffer) => printLines(chunk));
      // tshark says so each time it forgets its state: that is expected.
      tshark.stderr?.on("data", (chunk: Buffer) => printLines(chunk, /^resetting session\.?$/));

      const kubectlEnded = once((line: string) => {
        pipeline.kubectlDone = true;
        tshark.stdin?.end();

        if (several) {
          // One pod's end (it was deleted, say) is news while others run on.
          if (!stopping) {
            print(`${prefix}${line}`);
          }
        } else {
          captureEnd ??= `${line} Save the packets or open them in Wireshark from the toolbar.`;
        }

        finishWhenDone();
      });

      const tsharkEnded = once((reason: string) => {
        pipeline.tsharkDone = true;

        if (!pipeline.kubectlDone) {
          print(`${prefix}${reason}`);

          if (several) {
            stopPod(pipeline);
          } else {
            stop(reason);
          }
        }

        finishWhenDone();
      });

      child.on("error", (error) => kubectlEnded(`Failed to run kubectl: ${error.message}`));
      child.on("exit", (code, signal) =>
        kubectlEnded(stopping ? "Capture stopped." : `Capture ended (${signal ?? `exit code ${code}`}).`),
      );
      tshark.on("error", (error) => tsharkEnded(`Failed to start tshark: ${error.message}`));
      tshark.on("exit", (code, signal) => tsharkEnded(`tshark stopped (${signal ?? `exit code ${code}`}).`));
    }

    this.dependencies.emitAppEvent({ name: this.ShellType, action: "open" });
  }

  protected async runTrafficCommand(
    command: TrafficCommand,
    pipelines: PodPipeline[],
    merger: TrafficMerger,
    capture: PodSniffCapture,
    env: Partial<Record<string, string>>,
  ) {
    const { showSaveDialog, writeFile, spawn, directoryForTemp } = this.dependencies;

    if (command === "clear") {
      for (const { decoder, packets } of pipelines) {
        decoder.clear();
        packets.clear();
      }

      merger.clear();
      capture.sendTraffic(merger.snapshot());

      return;
    }

    const pcaps = pipelines.flatMap(({ pod, packets }) => {
      const data = packets.toBuffer();

      return data ? [{ pod, data }] : [];
    });
    const packetCount = pipelines.reduce((sum, { packets }) => sum + packets.packetCount, 0);

    if (pcaps.length === 0) {
      capture.print("No packets have been captured yet.");

      return;
    }

    // Several pods' packets are merged into one file by Wireshark's mergecap,
    // which writes pcapng.
    const several = pipelines.length > 1;
    const extension = several ? "pcapng" : "pcap";
    const name = this.spec.workload?.split("/")[1] ?? this.spec.pod;
    const write = async (filePath: string) => {
      if (several) {
        await this.mergePcaps(pcaps, filePath, env);
      } else {
        await writeFile(filePath, pcaps[0].data);
      }
    };

    if (command === "save-pcap") {
      const { canceled, filePath } = await showSaveDialog({
        title: "Save Capture",
        defaultPath: pcapFileName(name, new Date(), extension),
        filters: [{ name: "Packet capture", extensions: [extension] }],
      });

      if (canceled || !filePath) {
        return;
      }

      await write(filePath);
      capture.print(`Saved ${packetCount} packets to ${filePath}`);

      return;
    }

    const wireshark = await this.findWireshark(env.PATH);
    const filePath = path.join(directoryForTemp, pcapFileName(name, new Date(), extension));

    await write(filePath);

    const viewer = spawn(wireshark, ["-r", filePath], { detached: true, stdio: "ignore" });

    viewer.on("error", (error) => capture.print(`Failed to start Wireshark: ${error.message}`));
    viewer.unref();
    capture.print(`Opened ${packetCount} packets in Wireshark.`);
  }

  /**
   * Writes the pods' packets into one file, in the order they were captured,
   * with Wireshark's mergecap.
   */
  protected async mergePcaps(
    pcaps: { pod: string; data: Buffer }[],
    outputPath: string,
    env: Partial<Record<string, string>>,
  ) {
    const { writeFile, removePath, spawn, directoryForTemp } = this.dependencies;
    const mergecap = await this.findWiresharkTool("mergecap", env.PATH);
    const directory = path.join(directoryForTemp, `ims-scope-capture-${uuid().slice(0, 8)}`);
    const inputs = pcaps.map(({ pod }) => path.join(directory, `${pod}.pcap`));

    try {
      await Promise.all(pcaps.map(({ data }, index) => writeFile(inputs[index], data)));

      await new Promise<void>((resolve, reject) => {
        const child = spawn(mergecap, ["-w", outputPath, ...inputs], { stdio: ["ignore", "ignore", "pipe"] });
        let errors = "";

        child.stderr?.on("data", (chunk: Buffer) => (errors += chunk.toString()));
        child.on("error", reject);
        child.on("exit", (code) =>
          code === 0 ? resolve() : reject(new Error(`mergecap failed: ${errors.trim() || `exit code ${code}`}`)),
        );
      });
    } finally {
      await removePath(directory).catch(() => {});
    }
  }
}

/** One pod's part of a capture shown in the app. */
interface PodPipeline {
  pod: string;
  /** kubectl's arguments to run a command in the pod's capture container. */
  execArgs: string[];
  decoder: TrafficDecoder;
  packets: PcapBuffer;
  /** The kubectl streaming tcpdump's packets, once started. */
  kubectl?: ChildProcess;
  kubectlDone: boolean;
  tsharkDone: boolean;
}
