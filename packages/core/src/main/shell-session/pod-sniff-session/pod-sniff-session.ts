/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import assert from "node:assert";
import path from "node:path";
import { CoreV1Api, Watch } from "@kubernetes/client-node";
import { once } from "es-toolkit";
import { get } from "es-toolkit/compat";
import { v4 as uuid } from "uuid";
import { TerminalChannels } from "../../../common/terminal/channels";
import { isPodSniffExpired } from "../../../common/terminal/pod-sniff";
import { ShellOpenError, ShellSession } from "../shell-session";
import { describeError, fatalWaitingReasons } from "../temp-shell-session/temp-shell-session";
import type { ChildProcess } from "node:child_process";

import type { KubeConfig, V1EphemeralContainer, V1Pod } from "@kubernetes/client-node";

import type { Cluster } from "../../../common/cluster/cluster";
import type { TerminalMessage } from "../../../common/terminal/channels";
import type { PodSniffSpec } from "../../../common/terminal/pod-sniff";
import type { Spawn } from "../../child-process/spawn.injectable";
import type { LoadProxyKubeconfig } from "../../cluster/load-proxy-kubeconfig.injectable";
import type { Kubectl } from "../../kubectl/kubectl";
import type { ShellSessionArgs, ShellSessionDependencies } from "../shell-session";

export interface PodSniffSessionArgs extends ShellSessionArgs {
  cluster: Cluster;
  kubectl: Kubectl;
  spec: PodSniffSpec;
}

export interface PodSniffSessionDependencies extends ShellSessionDependencies {
  loadProxyKubeconfig: LoadProxyKubeconfig;
  spawn: Spawn;
  platform: NodeJS.Platform;
}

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

export function buildSniffContainer(name: string, spec: PodSniffSpec): V1EphemeralContainer {
  return {
    name,
    image: spec.image,
    // The container lives exactly as long as the capture may: tcpdump runs in
    // it through exec, and goes when the container does.
    command: ["sh", "-c", sniffContainerScript, "ims-sniff", String(spec.durationMinutes * 60)],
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
   * Writes a line into the tab. The first one also marks the tab as ready,
   * which clears the startup status lines.
   */
  protected print(line: string) {
    this.send({ type: TerminalChannels.STDOUT, data: `${line.replace(/\r?\n/g, "\r\n")}\r\n` });
  }

  /**
   * @param searchPath the user's shell PATH: an app started from the Dock or
   * the Start menu has a much shorter one of its own
   */
  protected async findWireshark(searchPath: string | undefined): Promise<string> {
    const { platform, stat } = this.dependencies;
    const candidates = this.spec.wiresharkPath ? [this.spec.wiresharkPath] : wiresharkCandidates(platform, searchPath);

    for (const candidate of candidates) {
      try {
        if ((await stat(candidate)).isFile()) {
          return candidate;
        }
      } catch {
        // not there: try the next one
      }
    }

    if (this.spec.wiresharkPath) {
      throw new Error(`Wireshark was not found at ${this.spec.wiresharkPath}`);
    }

    const hint = platform === "darwin" ? " (for example with: brew install --cask wireshark)" : "";

    throw new Error(`Wireshark was not found. Install it${hint}, or set its path in the capture dialog.`);
  }

  public async open() {
    const { kubectl } = this;
    const { namespace, pod } = this.spec;

    assert(kubectl, "A capture session always has a kubectl");

    if (isPodSniffExpired(this.spec)) {
      throw new ShellOpenError("capture ended", {
        cause: new Error("This capture has ended. Start a new one from the pod's menu."),
      });
    }

    let wireshark: string;
    let env: Partial<Record<string, string>>;

    try {
      // Before touching the pod, so that a missing Wireshark leaves nothing
      // behind in it.
      env = await this.getCachedShellEnv();
      wireshark = await this.findWireshark(env.PATH);

      const proxyKubeconfig = await this.dependencies.loadProxyKubeconfig();

      this.status.info(`Adding capture container ${this.containerName} to pod ${namespace}/${pod} ...`);
      await this.addSniffContainer(proxyKubeconfig.makeApiClient(CoreV1Api));

      this.status.info(`Waiting for the capture container (image ${this.spec.image}) ...`);
      await this.waitForRunningContainer(proxyKubeconfig);
    } catch (error) {
      throw new ShellOpenError("failed to start the capture", { cause: new Error(describeError(error)) });
    }

    this.startCapture(await kubectl.getPath(), wireshark, env);
  }

  protected async addSniffContainer(coreApi: CoreV1Api) {
    const { namespace, pod: name } = this.spec;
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

  protected waitForRunningContainer(kc: KubeConfig): Promise<void> {
    const { namespace, pod: podName } = this.spec;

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

  protected startCapture(kubectlPath: string, wiresharkPath: string, env: Partial<Record<string, string>>) {
    const { spawn, logger } = this.dependencies;
    const { namespace, pod } = this.spec;
    const execArgs = ["exec", "-n", namespace, pod, "-c", this.containerName, "--"];

    this.print(
      `Capturing the traffic of pod ${namespace}/${pod}` +
        `${this.spec.filter ? ` matching "${this.spec.filter}"` : ""} on interface ${this.spec.interface}` +
        ` for up to ${this.spec.durationMinutes} minutes.`,
    );
    this.print("The packets open in Wireshark. Close this tab or press Ctrl+C to stop.");
    this.print("");

    const viewer: ChildProcess = spawn(wiresharkPath, buildWiresharkArgs(this.spec), {
      stdio: ["pipe", "ignore", "ignore"],
    });
    const capture: ChildProcess = spawn(
      kubectlPath,
      [...execArgs, "sh", "-c", tcpdumpLauncher, "ims-scope-sniff", ...buildTcpdumpArgs(this.spec)],
      { env, stdio: ["ignore", "pipe", "pipe"] },
    );

    let stopping = false;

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

      if (capture.exitCode === null) {
        capture.kill();
        stopRemote();
      }
    });

    // Wireshark keeps the packets it got: only its input ends.
    viewer.stdin?.on("error", () => {});
    capture.stdout?.pipe(viewer.stdin!);

    capture.stderr?.on("data", (chunk: Buffer) => {
      for (const line of chunk.toString().split(/\r?\n/)) {
        if (line.trim()) {
          this.print(line);
        }
      }
    });

    capture.on("error", (error) => {
      this.print(`Failed to run kubectl: ${error.message}`);
      viewer.stdin?.end();
    });

    viewer.on("error", (error) => {
      this.print(`Failed to start Wireshark: ${error.message}`);
      stop("Wireshark failed to start");
    });

    capture.on("exit", (code, signal) => {
      viewer.stdin?.end();

      if (!this.websocketClosed) {
        this.print("");
        this.print(
          stopping
            ? "Capture stopped. Wireshark keeps the packets captured so far."
            : `Capture ended (${signal ?? `exit code ${code}`}). Wireshark keeps the packets captured.`,
        );
      }
    });

    viewer.on("exit", () => {
      if (capture.exitCode === null && !stopping) {
        this.print("Wireshark was closed.");
        stop("Wireshark was closed");
      }
    });

    this.websocket.on("message", (raw: unknown) => {
      try {
        const message: TerminalMessage = JSON.parse(String(raw));

        if (message.type === TerminalChannels.STDIN && message.data.includes("\x03")) {
          stop("Ctrl+C in the tab");
        }
      } catch {
        // not a terminal message: ignore
      }
    });

    this.websocket.once("close", () => {
      this.websocketClosed = true;
      stop("the tab was closed");
    });

    this.dependencies.emitAppEvent({ name: this.ShellType, action: "open" });
  }

  protected websocketClosed = false;
}
