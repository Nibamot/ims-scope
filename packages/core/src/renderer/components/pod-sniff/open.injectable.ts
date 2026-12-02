/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { getInjectable } from "@ogre-tools/injectable";
import { action } from "mobx";
import podSniffDialogStateInjectable from "./state.injectable";

export type OpenPodSniffDialog = (pod: { namespace: string; pod: string }) => void;

const openPodSniffDialogInjectable = getInjectable({
  id: "open-pod-sniff-dialog",
  instantiate: (di): OpenPodSniffDialog => {
    const state = di.inject(podSniffDialogStateInjectable);

    return action((pod) => state.set(pod));
  },
});

export default openPodSniffDialogInjectable;
