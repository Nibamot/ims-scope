/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Copyright (c) OpenLens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { KubeObjectStore } from "../../../../common/k8s-api/kube-object.store";

import type { ClusterRoleApi } from "@nibamot/kube-api";
import type { ClusterRole, ClusterRoleData } from "@nibamot/kube-object";

import type { ItemSorting } from "../../../../common/item.store";

export class ClusterRoleStore extends KubeObjectStore<ClusterRole, ClusterRoleApi, ClusterRoleData> {
  protected readonly sorting: ItemSorting<ClusterRole> = {
    by: [(clusterRole) => clusterRole.kind, (clusterRole) => clusterRole.getName()],
  };
}
