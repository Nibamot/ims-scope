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
import { RolloutHistoryDialog } from "./dialog";
import rolloutHistoryDialogStateInjectable from "./dialog-state.injectable";

import type { KubeObject } from "@nibamot/kube-object";

import type { DiContainerForInjection } from "@ogre-tools/injectable";

import type { KubeObjectMenuProps } from "../../../renderer/components/kube-object-menu/kube-object-menu";
import type { RolloutHistoryKind } from "../common/rollout-history";

const rolloutHistoryMenuItem = (kind: RolloutHistoryKind) =>
  getInjectable({
    id: `rollout-history-menu-${kind.toLowerCase()}`,
    instantiate: (di: DiContainerForInjection) => {
      const state = di.inject(rolloutHistoryDialogStateInjectable);

      return {
        kind,
        apiVersions: ["apps/v1"],
        enabled: computed(() => true),
        // Right after Set image, whose changes it lists and undoes.
        orderNumber: 32,
        Component: ({ object, toolbar }: KubeObjectMenuProps<KubeObject>) => (
          <MenuItem onClick={() => state.open(object)} data-testid={`rollout-history-menu-${kind.toLowerCase()}`}>
            <Icon material="history" interactive={toolbar} tooltip="Rollout history" />
            <span className="title">Rollout history...</span>
          </MenuItem>
        ),
      };
    },
    injectionToken: kubeObjectMenuItemInjectionToken,
  });

export const rolloutHistoryMenuForDeploymentInjectable = rolloutHistoryMenuItem("Deployment");
export const rolloutHistoryMenuForStatefulSetInjectable = rolloutHistoryMenuItem("StatefulSet");
export const rolloutHistoryMenuForDaemonSetInjectable = rolloutHistoryMenuItem("DaemonSet");

export const rolloutHistoryDialogRegistrationInjectable = getInjectable({
  id: "rollout-history-dialog-registration",
  instantiate: () => ({
    id: "rollout-history-dialog",
    shouldRender: computed(() => true),
    Component: RolloutHistoryDialog,
  }),
  injectionToken: clusterFrameChildComponentInjectionToken,
});
