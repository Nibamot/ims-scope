/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { Icon } from "@nibamot/icon";
import { withInjectables } from "@ogre-tools/injectable-react";
import { computed } from "mobx";
import hideDetailsInjectable from "../kube-detail-params/hide-details.injectable";
import { MenuItem } from "../menu";
import openPodSniffDialogInjectable from "./open.injectable";

import type { DaemonSet, Deployment, Job, KubeObject, ReplicaSet, StatefulSet } from "@nibamot/kube-object";

import type { HideDetails } from "../kube-detail-params/hide-details.injectable";
import type {
  KubeObjectMenuItem,
  KubeObjectMenuItemComponent,
} from "../kube-object-menu/kube-object-menu-item-injection-token";
import type { OpenPodSniffDialog } from "./open.injectable";
import type { PodSniffDialogWorkload } from "./state.injectable";

type Workload = Deployment | StatefulSet | DaemonSet | ReplicaSet | Job;

export interface WorkloadSniffMenuProps {
  object: KubeObject;
  toolbar: boolean;
}

interface Dependencies {
  openPodSniffDialog: OpenPodSniffDialog;
  hideDetails: HideDetails;
}

/**
 * What finds a workload's pods. A Deployment's pods belong to its ReplicaSets,
 * so they are found by its selector alone, or by its template's labels when
 * its selector has expressions only. Without labels, `undefined`: an empty
 * selector would match every pod of the namespace.
 */
export function workloadSniffTarget(workload: Workload): PodSniffDialogWorkload | undefined {
  const ownsPods = workload.kind !== "Deployment";
  const selectors = workload.getSelectors();
  const selector = selectors.length || ownsPods ? selectors : workload.getTemplateLabels();

  if (selector.length === 0) {
    return undefined;
  }

  return { kind: workload.kind, name: workload.getName(), uid: workload.getId(), selector, ownsPods };
}

const NonInjectedWorkloadSniffMenu = ({
  object,
  toolbar,
  openPodSniffDialog,
  hideDetails,
}: WorkloadSniffMenuProps & Dependencies) => {
  const workload = workloadSniffTarget(object as Workload);

  if (!workload) {
    return null;
  }

  return (
    <MenuItem
      onClick={() => {
        // Hide the details first: hiding them changes the URL, and a dialog
        // closes itself on any navigation, so it would close this one at once.
        hideDetails();
        openPodSniffDialog({ namespace: object.getNs() ?? "", workload });
      }}
    >
      <Icon material="wifi_tethering" interactive={toolbar} tooltip={toolbar && "Capture traffic"} />
      <span className="title">Capture traffic</span>
    </MenuItem>
  );
};

export const WorkloadSniffMenu = withInjectables<Dependencies, WorkloadSniffMenuProps>(NonInjectedWorkloadSniffMenu, {
  getProps: (di, props) => ({
    ...props,
    openPodSniffDialog: di.inject(openPodSniffDialogInjectable),
    hideDetails: di.inject(hideDetailsInjectable),
  }),
});

/** The menu item of one kind of workload. */
export const workloadSniffMenuItem = (kind: Workload["kind"], apiVersions: string[]): KubeObjectMenuItem => ({
  kind,
  apiVersions,
  Component: WorkloadSniffMenu as KubeObjectMenuItemComponent,
  enabled: computed(() => true),
  // After the workload's own items (Logs, Scale, Restart ...).
  orderNumber: 45,
});
