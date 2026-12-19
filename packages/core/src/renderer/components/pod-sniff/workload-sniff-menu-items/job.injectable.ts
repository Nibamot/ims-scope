/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { getInjectable } from "@ogre-tools/injectable";
import { kubeObjectMenuItemInjectionToken } from "../../kube-object-menu/kube-object-menu-item-injection-token";
import { workloadSniffMenuItem } from "../workload-sniff-menu";

const jobSniffMenuInjectable = getInjectable({
  id: "job-sniff-menu",
  instantiate: () => workloadSniffMenuItem("Job", ["batch/v1"]),
  injectionToken: kubeObjectMenuItemInjectionToken,
});

export default jobSniffMenuInjectable;
