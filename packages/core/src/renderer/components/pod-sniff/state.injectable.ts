/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { getInjectable } from "@ogre-tools/injectable";
import { observable } from "mobx";

export interface PodSniffDialogState {
  namespace: string;
  pod: string;
}

const podSniffDialogStateInjectable = getInjectable({
  id: "pod-sniff-dialog-state",
  instantiate: () => observable.box<PodSniffDialogState | undefined>(undefined),
});

export default podSniffDialogStateInjectable;
