/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { Icon } from "@nibamot/icon";
import { clusterFrameChildComponentInjectionToken } from "@nibamot/react-application";
import { getInjectable } from "@ogre-tools/injectable";
import { computed } from "mobx";
import { kubeObjectMenuItemInjectionToken } from "../../../renderer/components/kube-object-menu/kube-object-menu-item-injection-token";
import { MenuItem } from "../../../renderer/components/menu";
import { SetImageDialog } from "./dialog";
import setImageDialogStateInjectable from "./dialog-state.injectable";

import type { KubeObject } from "@nibamot/kube-object";

import type { DiContainerForInjection } from "@ogre-tools/injectable";

import type { KubeObjectMenuProps } from "../../../renderer/components/kube-object-menu/kube-object-menu";
import type { SetImageKind } from "../common/set-image";

const setImageMenuItem = (kind: SetImageKind, apiVersions: string[], orderNumber: number) =>
  getInjectable({
    id: `set-image-menu-${kind.toLowerCase()}`,
    instantiate: (di: DiContainerForInjection) => {
      const state = di.inject(setImageDialogStateInjectable);

      return {
        kind,
        apiVersions,
        enabled: computed(() => true),
        orderNumber,
        Component: ({ object, toolbar }: KubeObjectMenuProps<KubeObject>) => (
          <MenuItem onClick={() => state.open(object)} data-testid={`set-image-menu-${kind.toLowerCase()}`}>
            <Icon material="published_with_changes" interactive={toolbar} tooltip="Set image" />
            <span className="title">Set image...</span>
          </MenuItem>
        ),
      };
    },
    injectionToken: kubeObjectMenuItemInjectionToken,
  });

// After the pod actions (attach, shell, debug, logs, capture), and after Logs, Scale and Restart.
export const setImageMenuForPodInjectable = setImageMenuItem("Pod", ["v1"], 5);
export const setImageMenuForDeploymentInjectable = setImageMenuItem("Deployment", ["apps/v1"], 31);
export const setImageMenuForStatefulSetInjectable = setImageMenuItem("StatefulSet", ["apps/v1"], 31);
export const setImageMenuForDaemonSetInjectable = setImageMenuItem("DaemonSet", ["apps/v1"], 31);

export const setImageDialogRegistrationInjectable = getInjectable({
  id: "set-image-dialog-registration",
  instantiate: () => ({
    id: "set-image-dialog",
    shouldRender: computed(() => true),
    Component: SetImageDialog,
  }),
  injectionToken: clusterFrameChildComponentInjectionToken,
});
