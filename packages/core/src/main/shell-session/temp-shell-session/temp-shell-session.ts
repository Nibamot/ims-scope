/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import assert from "node:assert";
import { BatchV1Api, Watch } from "@kubernetes/client-node";
import { once } from "es-toolkit";
import { get } from "es-toolkit/compat";
import { v4 as uuid } from "uuid";
import { tempShellLabel } from "../../../common/terminal/temp-shell";
import { ShellOpenError, ShellSession } from "../shell-session";

import type { KubeConfig, V1Job, V1Pod } from "@kubernetes/client-node";

import type { Cluster } from "../../../common/cluster/cluster";
import type { TempShellSpec } from "../../../common/terminal/temp-shell";
import type { LoadProxyKubeconfig } from "../../cluster/load-proxy-kubeconfig.injectable";
import type { Kubectl } from "../../kubectl/kubectl";
import type { ShellSessionArgs, ShellSessionDependencies } from "../shell-session";

export interface TempShellSessionArgs extends ShellSessionArgs {
  cluster: Cluster;
  kubectl: Kubectl;
  spec: TempShellSpec;
}

export interface TempShellSessionDependencies extends ShellSessionDependencies {
  loadProxyKubeconfig: LoadProxyKubeconfig;
}

/**
 * How long to wait for the pod to start: long enough to pull a large image such
 * as netshoot over a slow link.
 */
const podStartTimeoutMs = 5 * 60 * 1000;

/**
 * Waiting reasons after which the pod will not start without the user changing
 * something, so there is no point in waiting out the timeout.
 */
export const fatalWaitingReasons = new Set([
  "ErrImagePull",
  "ImagePullBackOff",
  "InvalidImageName",
  "ErrImageNeverPull",
  "CreateContainerConfigError",
  "CreateContainerError",
]);

/**
 * Prefer the friendliest shell the image has. netshoot ships zsh; a custom
 * image may only have sh.
 */
const shellCommand =
  "if command -v zsh >/dev/null 2>&1; then exec zsh -l; " +
  "elif command -v bash >/dev/null 2>&1; then exec bash -l; " +
  "else exec sh -l; fi";

export function buildTempShellJob(jobName: string, spec: TempShellSpec): V1Job {
  const labels = {
    "app.kubernetes.io/managed-by": "ims-scope",
    [tempShellLabel]: jobName,
  };

  return {
    apiVersion: "batch/v1",
    kind: "Job",
    metadata: {
      name: jobName,
      namespace: spec.namespace,
      labels,
    },
    spec: {
      // The time limit: past it, the Job controller kills the pod ...
      activeDeadlineSeconds: spec.ttlMinutes * 60,
      // ... and as soon as the Job has finished, for whatever reason, the TTL
      // controller deletes it together with its pod.
      ttlSecondsAfterFinished: 0,
      backoffLimit: 0,
      template: {
        metadata: { labels },
        spec: {
          restartPolicy: "Never",
          terminationGracePeriodSeconds: 0,
          // A debugging shell has no business acting as the namespace's
          // default service account.
          automountServiceAccountToken: false,
          imagePullSecrets: spec.imagePullSecret ? [{ name: spec.imagePullSecret }] : undefined,
          containers: [
            {
              name: "shell",
              image: spec.image,
              command: ["sh", "-c", shellCommand],
              stdin: true,
              stdinOnce: true,
              tty: true,
            },
          ],
        },
      },
    },
  };
}

/**
 * Pod states mapped to what the user should see: `ready` once it runs,
 * `failed` with a reason once it never will, otherwise still waiting.
 */
export function classifyTempShellPod(pod: V1Pod): { state: "ready" } | { state: "failed"; reason: string } | undefined {
  const { status } = pod;

  switch (status?.phase) {
    case "Running":
      return { state: "ready" };
    case "Succeeded":
    case "Failed": {
      const terminated = status.containerStatuses?.find((container) => container.state?.terminated)?.state?.terminated;
      const reason =
        status.message ||
        (terminated && `${terminated.reason ?? "terminated"} (exit code ${terminated.exitCode})`) ||
        "the pod stopped before the shell could attach";

      return { state: "failed", reason };
    }
  }

  const waiting = status?.containerStatuses?.find((container) => container.state?.waiting)?.state?.waiting;

  if (waiting?.reason && fatalWaitingReasons.has(waiting.reason)) {
    return { state: "failed", reason: `${waiting.reason}: ${waiting.message ?? "the container cannot be started"}` };
  }

  // Anything else, including an unschedulable pod (the cluster may still
  // scale up), is worth waiting for.
  return undefined;
}

/**
 * The message worth showing for a failure: for an API error, the status
 * message from its body (such as "jobs.batch is forbidden: ..."), not the
 * whole response.
 */
export function describeError(error: unknown): string {
  const body: unknown = get(error, "body");

  if (typeof body === "string") {
    try {
      const message = get(JSON.parse(body), "message");

      if (typeof message === "string" && message) {
        return message;
      }
    } catch {
      // not JSON: fall through
    }
  }

  const message = get(body, "message");

  if (typeof message === "string" && message) {
    return message;
  }

  if (error instanceof Error) {
    return error.message;
  }

  return error ? String(error) : "unknown error";
}

export class TempShellSession extends ShellSession {
  ShellType = "temp-shell";

  protected readonly jobName = `temp-shell-${uuid().slice(0, 8)}`;
  protected readonly spec: TempShellSpec;
  protected readonly cwd: string | undefined = undefined;

  constructor(
    protected readonly dependencies: TempShellSessionDependencies,
    { spec, ...args }: TempShellSessionArgs,
  ) {
    super(dependencies, args);
    this.spec = spec;
  }

  public async open() {
    const { kubectl } = this;

    assert(kubectl, "A temp shell session always has a kubectl");

    const env = await this.getCachedShellEnv();

    // The connection dropped (say, the computer slept) but the attached
    // kubectl kept running: resume it rather than starting a second pod.
    if (this.dependencies.shellSessionProcesses.has(this.terminalId)) {
      return this.openShellProcess(await kubectl.getPath(), [], env);
    }

    const proxyKubeconfig = await this.dependencies.loadProxyKubeconfig();
    const batchApi = proxyKubeconfig.makeApiClient(BatchV1Api);
    const { namespace } = this.spec;

    const cleanup = once(() => {
      batchApi
        .deleteNamespacedJob({ name: this.jobName, namespace, propagationPolicy: "Background" })
        .catch((error) => {
          // Already gone, most likely because its time limit ran out.
          if (get(error, "code") === 404) {
            return;
          }

          this.dependencies.logger.warn(`[TEMP-SHELL]: failed to remove job ${namespace}/${this.jobName}`, error);
        });
    });

    let podName: string;

    try {
      this.status.info(`Creating temp shell in namespace ${namespace} (image ${this.spec.image}) ...`);
      await batchApi.createNamespacedJob({ namespace, body: buildTempShellJob(this.jobName, this.spec) });

      this.status.info("Waiting for the temp shell pod ...");
      podName = await this.waitForRunningPod(proxyKubeconfig);
    } catch (error) {
      cleanup();

      // Reported once, by the caller, as "Failed to open the shell session:
      // <the cause's message>".
      throw new ShellOpenError("failed to create temp shell pod", { cause: new Error(describeError(error)) });
    }

    const args = ["attach", "-q", "-i", "-t", "-n", namespace, "-c", "shell", podName];

    try {
      await this.openShellProcess(await kubectl.getPath(), args, env);
    } catch (error) {
      cleanup();
      throw error;
    }

    // The attached kubectl exits when the tab is closed (the session kills it)
    // or when the user leaves the shell: either way the pod is done with. A
    // dropped connection does not kill it, so this does not fire on sleep.
    const shellProcess = this.dependencies.shellSessionProcesses.get(this.terminalId);

    if (shellProcess) {
      shellProcess.onExit(cleanup);
    } else {
      cleanup();
    }
  }

  protected waitForRunningPod(kc: KubeConfig): Promise<string> {
    const { namespace } = this.spec;

    return new Promise((resolve, reject) => {
      let abort: (() => void) | undefined;
      let reportedUnschedulable = false;

      const timeout = setTimeout(() => {
        this.dependencies.logger.error(`[TEMP-SHELL]: timed out waiting for job ${namespace}/${this.jobName}`);
        abort?.();
        reject(new Error("Timed out waiting for the temp shell pod to start"));
      }, podStartTimeoutMs);

      const settle = (fn: () => void) => {
        clearTimeout(timeout);
        abort?.();
        fn();
      };

      new Watch(kc)
        .watch(
          `/api/v1/namespaces/${namespace}/pods`,
          { labelSelector: `${tempShellLabel}=${this.jobName}` },
          (_type, pod: V1Pod) => {
            const result = classifyTempShellPod(pod);

            if (result?.state === "ready") {
              return settle(() => resolve(pod.metadata?.name ?? ""));
            }

            if (result?.state === "failed") {
              return settle(() => reject(new Error(result.reason)));
            }

            const unschedulable = pod.status?.conditions?.find(
              (condition) => condition.type === "PodScheduled" && condition.reason === "Unschedulable",
            );

            if (unschedulable && !reportedUnschedulable) {
              reportedUnschedulable = true;
              this.status.info(`The pod cannot be scheduled yet: ${unschedulable.message ?? "no reason given"}`);
            }
          },
          (error) => {
            settle(() => reject(error ?? new Error("The watch for the temp shell pod ended early")));
          },
        )
        .then((request) => {
          abort = () => request.abort();
        })
        .catch((error) => settle(() => reject(error)));
    });
  }
}
