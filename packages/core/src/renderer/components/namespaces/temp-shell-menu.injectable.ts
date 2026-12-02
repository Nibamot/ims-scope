/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { getInjectable } from "@ogre-tools/injectable";
import { computed } from "mobx";
import { kubeObjectMenuItemInjectionToken } from "../kube-object-menu/kube-object-menu-item-injection-token";
import { NamespaceTempShellMenu } from "./temp-shell-menu";

import type { KubeObjectMenuItemComponent } from "../kube-object-menu/kube-object-menu-item-injection-token";

const namespaceTempShellMenuInjectable = getInjectable({
  id: "namespace-temp-shell-menu",

  instantiate: () => ({
    kind: "Namespace",
    apiVersions: ["v1"],
    Component: NamespaceTempShellMenu as KubeObjectMenuItemComponent,
    enabled: computed(() => true),
    orderNumber: 1,
  }),
  injectionToken: kubeObjectMenuItemInjectionToken,
});

export default namespaceTempShellMenuInjectable;
