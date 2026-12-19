/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import type { Pod } from "@nibamot/kube-object";

import type { PodSniffDialogWorkload } from "./state.injectable";

/**
 * The pods of a workload that a capture can join, in name order: running, on
 * a Linux node (tcpdump is Linux only), not on their way out, and the
 * workload's own (a selector can match another workload's pods too).
 */
export function capturablePods(pods: Pod[], workload: Pick<PodSniffDialogWorkload, "uid" | "ownsPods">): string[] {
  return pods
    .filter(
      (pod) =>
        pod.getStatusPhase() === "Running" &&
        pod.getSelectedNodeOs() !== "windows" &&
        !pod.metadata.deletionTimestamp &&
        (!workload.ownsPods || pod.getOwnerRefs().some((owner) => owner.uid === workload.uid)),
    )
    .map((pod) => pod.getName())
    .sort((a, b) => a.localeCompare(b));
}
