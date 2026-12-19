/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { getInjectable } from "@ogre-tools/injectable";
import { kubeObjectMenuItemInjectionToken } from "../../kube-object-menu/kube-object-menu-item-injection-token";
import { workloadSniffMenuItem } from "../workload-sniff-menu";

const daemonSetSniffMenuInjectable = getInjectable({
  id: "daemon-set-sniff-menu",
  instantiate: () => workloadSniffMenuItem("DaemonSet", ["apps/v1"]),
  injectionToken: kubeObjectMenuItemInjectionToken,
});

export default daemonSetSniffMenuInjectable;
