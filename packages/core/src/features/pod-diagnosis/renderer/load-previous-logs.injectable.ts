/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { getInjectable } from "@ogre-tools/injectable";
import callForLogsInjectable from "../../../renderer/components/dock/logs/call-for-logs.injectable";

import type { Pod } from "@nibamot/kube-object";

export const previousLogsTailLines = 30;
export const previousLogsMaxChars = 16 * 1024;

export type LoadPreviousLogs = (
  pod: Pod,
  container: string,
  instance: "previous" | "current",
  signal: AbortSignal,
) => Promise<string>;

/**
 * Reads the last lines a container instance wrote before it stopped: the previous instance, or
 * the current one while it sits terminated between restarts.
 * The size is capped here, not with `limitBytes`, because the server applies that
 * from the start of the tail and would cut off the lines nearest the crash.
 */
const loadPreviousLogsInjectable = getInjectable({
  id: "pod-diagnosis-load-previous-logs",
  instantiate: (di): LoadPreviousLogs => {
    const callForLogs = di.inject(callForLogsInjectable);

    return async (pod, container, instance, signal) => {
      const logs = await callForLogs(
        { name: pod.getName(), namespace: pod.getNs() },
        { container, previous: instance === "previous", tailLines: previousLogsTailLines },
        signal,
      );

      // The kubelet answers 200 with this text once the container's logs are gone
      if (/^unable to retrieve container logs for /.test(logs)) {
        throw new Error("the container's logs are no longer kept on the node");
      }

      return lastChars(logs.trimEnd(), previousLogsMaxChars);
    };
  },
});

export function lastChars(text: string, max: number) {
  if (text.length <= max) {
    return text;
  }

  const tail = text.slice(-max);
  const firstBreak = tail.indexOf("\n");

  // Drop the partial first line
  return firstBreak >= 0 ? tail.slice(firstBreak + 1) : tail;
}

export default loadPreviousLogsInjectable;
