/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import {
  apiServerProblems,
  certificateRequestProblems,
  controlPlaneIsVisible,
  nodeProblems,
  parseKubernetesVersion,
} from "../common/find-component-problems";
import { daemonSetProblems, deploymentProblems, podProblems } from "../common/find-workload-problems";
import { componentsNamespace, sortProblems } from "../common/problem";

import type { NodeShape } from "../common/find-component-problems";
import type { Problem } from "../common/problem";
import type { ClusterComponents } from "./load-cluster-components.injectable";

export interface ComponentProblemsAndNotes {
  problems: Problem[];
  /** What could not be checked, and why. */
  notes: string[];
}

const unreadable = (status: "forbidden" | "failed", what: string, error?: string) =>
  status === "forbidden" ? `${what}: not visible with your permissions.` : `${what}: could not be read (${error}).`;

/**
 * The problems of what runs the cluster: the nodes the store watches, and what
 * `loadClusterComponents` last read. Until that first read, only the nodes count.
 */
export function componentProblemsAndNotes(
  nodes: NodeShape[],
  components: ClusterComponents | undefined,
  now: Date,
): ComponentProblemsAndNotes {
  const problems = nodeProblems(nodes, parseKubernetesVersion(components?.apiServerVersion), now);
  const notes: string[] = [];

  if (!components) {
    return { problems: sortProblems(problems), notes };
  }

  const { kubeSystem, readyz, certificateRequests } = components;

  if (kubeSystem.status === "ok") {
    const { pods, deployments, daemonSets, events } = kubeSystem.value;
    const eventsOf = (object: { metadata: { uid?: string } }) =>
      events.filter((event) => event.involvedObject.uid === object.metadata.uid);

    problems.push(
      ...podProblems(pods, eventsOf, now),
      ...deploymentProblems(deployments),
      ...daemonSetProblems(daemonSets),
    );

    if (!controlPlaneIsVisible(pods)) {
      notes.push(
        `Control plane: no API server, etcd, scheduler or controller-manager pods in ${componentsNamespace}. On a managed cluster (EKS, GKE, AKS) the provider runs them out of sight; their health shows only through the API server checks.`,
      );
    }
  } else {
    notes.push(
      unreadable(
        kubeSystem.status,
        `Pods in ${componentsNamespace}`,
        kubeSystem.status === "failed" ? kubeSystem.error : undefined,
      ),
    );
  }

  if (readyz.status === "ok") {
    problems.push(...apiServerProblems(readyz.value.httpStatus, readyz.value.body));
  } else {
    notes.push(
      unreadable(readyz.status, "API server checks (/readyz)", readyz.status === "failed" ? readyz.error : undefined),
    );
  }

  if (certificateRequests.status === "ok") {
    problems.push(...certificateRequestProblems(certificateRequests.value, now));
  } else {
    notes.push(
      unreadable(
        certificateRequests.status,
        "Kubelet certificate requests",
        certificateRequests.status === "failed" ? certificateRequests.error : undefined,
      ),
    );
  }

  return { problems: sortProblems(problems), notes };
}
