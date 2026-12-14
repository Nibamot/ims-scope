/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { findWorkloadProblems } from "../common/find-workload-problems";
import { componentsNamespace, sortProblems } from "../common/problem";

import type { KubeObject } from "@nibamot/kube-object";

import type { EventStore } from "../../../renderer/components/events/store";
import type { PersistentVolumeClaimStore } from "../../../renderer/components/storage-volume-claims/store";
import type { DaemonSetStore } from "../../../renderer/components/workloads-daemonsets/store";
import type { DeploymentStore } from "../../../renderer/components/workloads-deployments/store";
import type { JobStore } from "../../../renderer/components/workloads-jobs/store";
import type { PodStore } from "../../../renderer/components/workloads-pods/store";
import type { StatefulSetStore } from "../../../renderer/components/workloads-statefulsets/store";
import type { Problem } from "../common/problem";

export interface WorkloadStores {
  podStore: PodStore;
  eventStore: EventStore;
  deploymentStore: DeploymentStore;
  statefulSetStore: StatefulSetStore;
  daemonSetStore: DaemonSetStore;
  jobStore: JobStore;
  claimStore: PersistentVolumeClaimStore;
}

// kube-system belongs to the cluster components, which read it on their own
const outsideComponents = <T extends KubeObject>(items: T[]) =>
  items.filter((item) => item.getNs() !== componentsNamespace);

/** The problems of the workloads in the selected namespaces, as the stores watch them. */
export function workloadProblems(stores: WorkloadStores, now: Date): Problem[] {
  return sortProblems(
    findWorkloadProblems(
      {
        pods: outsideComponents(stores.podStore.contextItems),
        deployments: outsideComponents(stores.deploymentStore.contextItems),
        statefulSets: outsideComponents(stores.statefulSetStore.contextItems),
        daemonSets: outsideComponents(stores.daemonSetStore.contextItems),
        jobs: outsideComponents(stores.jobStore.contextItems),
        claims: outsideComponents(stores.claimStore.contextItems),
        // Every object passed in came from a store, so it is a KubeObject
        eventsOf: (object) => stores.eventStore.getEventsByObject(object as KubeObject),
      },
      now,
    ),
  );
}
