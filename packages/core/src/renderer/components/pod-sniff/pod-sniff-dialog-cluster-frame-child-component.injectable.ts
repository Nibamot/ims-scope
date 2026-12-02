/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { clusterFrameChildComponentInjectionToken } from "@nibamot/react-application";
import { getInjectable } from "@ogre-tools/injectable";
import { computed } from "mobx";
import { PodSniffDialog } from "./dialog";

const podSniffDialogClusterFrameChildComponentInjectable = getInjectable({
  id: "pod-sniff-dialog-cluster-frame-child-component",

  instantiate: () => ({
    id: "pod-sniff-dialog",
    shouldRender: computed(() => true),
    Component: PodSniffDialog,
  }),

  injectionToken: clusterFrameChildComponentInjectionToken,
});

export default podSniffDialogClusterFrameChildComponentInjectable;
