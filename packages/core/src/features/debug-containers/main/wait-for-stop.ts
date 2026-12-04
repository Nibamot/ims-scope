/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import type { V1Pod } from "@kubernetes/client-node";

export interface WaitForStopOptions {
  readPod: () => Promise<V1Pod>;
  container: string;
  timeoutMs?: number;
  intervalMs?: number;
}

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const hasStopped = (pod: V1Pod, container: string) => {
  const status = pod.status?.ephemeralContainerStatuses?.find((candidate) => candidate.name === container);

  return Boolean(status?.state?.terminated);
};

/**
 * Waits until the pod reports the ephemeral container as terminated, since the stop script only
 * sends a signal, which a main process can ignore: PID 1 of a container ignores every signal it
 * has no handler for. Returns whether the container stopped in time.
 */
export async function waitForContainerToStop({
  readPod,
  container,
  timeoutMs = 10_000,
  intervalMs = 500,
}: WaitForStopOptions): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;

  while (true) {
    if (hasStopped(await readPod(), container)) {
      return true;
    }

    if (Date.now() >= deadline) {
      return false;
    }

    await delay(intervalMs);
  }
}

export const stillRunningMessage = (container: string) =>
  `${container} is still running: its main process did not end on the stop signal. It ends by itself when that process exits, or when the pod is deleted.`;
