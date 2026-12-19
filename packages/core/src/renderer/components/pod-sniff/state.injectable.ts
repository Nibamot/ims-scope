/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { getInjectable } from "@ogre-tools/injectable";
import { observable } from "mobx";

/**
 * A workload whose running pods are all captured, found by its selector.
 */
export interface PodSniffDialogWorkload {
  kind: string;
  name: string;
  uid: string;
  /** Its pod selector, as `key=value` labels. */
  selector: string[];
  /**
   * Whether its pods belong to it directly. A Deployment's belong to its
   * ReplicaSets, so they are found by the selector alone.
   */
  ownsPods: boolean;
}

/** What the dialog captures: one pod, or the pods of a workload. */
export type PodSniffDialogState =
  | { namespace: string; pod: string; workload?: undefined }
  | { namespace: string; pod?: undefined; workload: PodSniffDialogWorkload };

const podSniffDialogStateInjectable = getInjectable({
  id: "pod-sniff-dialog-state",
  instantiate: () => observable.box<PodSniffDialogState | undefined>(undefined),
});

export default podSniffDialogStateInjectable;
