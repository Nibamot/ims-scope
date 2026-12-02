/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { clusterFrameChildComponentInjectionToken } from "@nibamot/react-application";
import { getInjectable } from "@ogre-tools/injectable";
import { computed } from "mobx";
import { TempShellDialog } from "./dialog";

const tempShellDialogClusterFrameChildComponentInjectable = getInjectable({
  id: "temp-shell-dialog-cluster-frame-child-component",

  instantiate: () => ({
    id: "temp-shell-dialog",
    shouldRender: computed(() => true),
    Component: TempShellDialog,
  }),

  injectionToken: clusterFrameChildComponentInjectionToken,
});

export default tempShellDialogClusterFrameChildComponentInjectable;
