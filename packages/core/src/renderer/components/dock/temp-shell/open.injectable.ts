/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { getInjectable } from "@ogre-tools/injectable";
import { action } from "mobx";
import clusterFrameContextForNamespacedResourcesInjectable from "../../../cluster-frame-context/for-namespaced-resources.injectable";
import tempShellDialogStateInjectable from "./state.injectable";

import type { ClusterContext } from "../../../cluster-frame-context/cluster-frame-context";

/**
 * Opens the temp shell dialog for `namespace`, or, without one, for the
 * namespace the user has selected in the namespace filter.
 */
export type OpenTempShellDialog = (namespace?: string) => void;

/**
 * The namespace filter can hold any number of namespaces, but a shell runs in
 * exactly one: take the selected one when there is just one, otherwise
 * "default" when it is allowed, otherwise the first selected. The dialog lets
 * the user change it either way.
 */
export function pickTempShellNamespace(
  context: Pick<ClusterContext, "allNamespaces" | "contextNamespaces" | "hasSelectedAll">,
) {
  const { allNamespaces, contextNamespaces, hasSelectedAll } = context;

  if (!hasSelectedAll && contextNamespaces.length === 1) {
    return contextNamespaces[0];
  }

  const candidates = hasSelectedAll ? allNamespaces : contextNamespaces;

  if (candidates.includes("default")) {
    return "default";
  }

  return candidates[0] ?? allNamespaces[0] ?? "default";
}

const openTempShellDialogInjectable = getInjectable({
  id: "open-temp-shell-dialog",
  instantiate: (di): OpenTempShellDialog => {
    const state = di.inject(tempShellDialogStateInjectable);
    const context = di.inject(clusterFrameContextForNamespacedResourcesInjectable);

    return action((namespace) => {
      state.set({ namespace: namespace ?? pickTempShellNamespace(context) });
    });
  },
});

export default openTempShellDialogInjectable;
