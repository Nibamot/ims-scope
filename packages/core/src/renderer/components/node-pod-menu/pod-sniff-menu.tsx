/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { Icon } from "@nibamot/icon";
import { Pod } from "@nibamot/kube-object";
import { withInjectables } from "@ogre-tools/injectable-react";
import hideDetailsInjectable from "../kube-detail-params/hide-details.injectable";
import { MenuItem } from "../menu";
import openPodSniffDialogInjectable from "../pod-sniff/open.injectable";

import type { KubeObject } from "@nibamot/kube-object";

import type { HideDetails } from "../kube-detail-params/hide-details.injectable";
import type { OpenPodSniffDialog } from "../pod-sniff/open.injectable";

export interface PodSniffMenuProps {
  object: KubeObject;
  toolbar: boolean;
}

interface Dependencies {
  openPodSniffDialog: OpenPodSniffDialog;
  hideDetails: HideDetails;
}

const NonInjectedPodSniffMenu = ({
  object,
  toolbar,
  openPodSniffDialog,
  hideDetails,
}: PodSniffMenuProps & Dependencies) => {
  let pod: Pod;

  try {
    pod = new Pod(object as any);
  } catch {
    return null;
  }

  // A capture joins the running pod; tcpdump is Linux only.
  if (pod.getStatusPhase() !== "Running" || pod.getSelectedNodeOs() === "windows") {
    return null;
  }

  return (
    <MenuItem
      onClick={() => {
        // Hide the details first: hiding them changes the URL, and a dialog
        // closes itself on any navigation, so it would close this one at once.
        hideDetails();
        openPodSniffDialog({ namespace: pod.getNs(), pod: pod.getName() });
      }}
    >
      <Icon material="wifi_tethering" interactive={toolbar} tooltip={toolbar && "Capture traffic"} />
      <span className="title">Capture traffic</span>
    </MenuItem>
  );
};

export const PodSniffMenu = withInjectables<Dependencies, PodSniffMenuProps>(NonInjectedPodSniffMenu, {
  getProps: (di, props) => ({
    ...props,
    openPodSniffDialog: di.inject(openPodSniffDialogInjectable),
    hideDetails: di.inject(hideDetailsInjectable),
  }),
});
