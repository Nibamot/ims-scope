/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { getInjectable } from "@ogre-tools/injectable";
import { action } from "mobx";
import podSniffDialogStateInjectable from "./state.injectable";

import type { PodSniffDialogState } from "./state.injectable";

export type OpenPodSniffDialog = (target: PodSniffDialogState) => void;

const openPodSniffDialogInjectable = getInjectable({
  id: "open-pod-sniff-dialog",
  instantiate: (di): OpenPodSniffDialog => {
    const state = di.inject(podSniffDialogStateInjectable);

    return action((target) => state.set(target));
  },
});

export default openPodSniffDialogInjectable;
