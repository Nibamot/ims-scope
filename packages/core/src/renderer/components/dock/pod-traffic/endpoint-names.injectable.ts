/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { getInjectable } from "@ogre-tools/injectable";
import { computed } from "mobx";
import serviceStoreInjectable from "../../network-services/store.injectable";
import nodeStoreInjectable from "../../nodes/store.injectable";
import podStoreInjectable from "../../workloads-pods/store.injectable";

import type { Node, Pod, Service } from "@nibamot/kube-object";

import type { IComputedValue } from "mobx";

export interface EndpointName {
  kind: "Pod" | "Service" | "Node";
  name: string;
  namespace?: string;
  /** For a pod, the workload it belongs to, such as a Deployment. */
  workload?: { kind: string; name: string };
}

/**
 * The workload a pod belongs to. A Deployment's pods belong to a ReplicaSet
 * named after it and the pod template's hash, which the pods carry as a label.
 */
export function workloadOfPod(pod: Pod): EndpointName["workload"] {
  const owner = pod.getOwnerRefs().find((ref) => ref.controller) ?? pod.getOwnerRefs()[0];

  if (!owner) {
    return undefined;
  }

  const hash = pod.metadata.labels?.["pod-template-hash"];

  if (owner.kind === "ReplicaSet" && hash && owner.name.endsWith(`-${hash}`)) {
    return { kind: "Deployment", name: owner.name.slice(0, -hash.length - 1) };
  }

  return { kind: owner.kind, name: owner.name };
}

export interface EndpointSources {
  pods: Pod[];
  services: Service[];
  nodes: Node[];
}

/**
 * Who an IP address is, by what the app knows of the cluster. A pod on the
 * host's network has its node's address, so it names nothing: the node does.
 */
export function buildEndpointNames({ pods, services, nodes }: EndpointSources): Map<string, EndpointName> {
  const names = new Map<string, EndpointName>();
  const add = (ip: string | undefined, name: EndpointName) => {
    if (ip && ip !== "None" && !names.has(ip)) {
      names.set(ip, name);
    }
  };

  for (const service of services) {
    for (const ip of service.getClusterIps()) {
      add(ip, { kind: "Service", name: service.getName(), namespace: service.getNs() });
    }
  }

  for (const pod of pods) {
    if (!pod.spec?.hostNetwork) {
      for (const ip of pod.getIPs()) {
        add(ip, { kind: "Pod", name: pod.getName(), namespace: pod.getNs(), workload: workloadOfPod(pod) });
      }
    }
  }

  for (const node of nodes) {
    for (const address of node.status?.addresses ?? []) {
      if (address.type === "InternalIP" || address.type === "ExternalIP") {
        add(address.address, { kind: "Node", name: node.getName() });
      }
    }
  }

  return names;
}

export type EndpointNames = IComputedValue<Map<string, EndpointName>>;

const endpointNamesInjectable = getInjectable({
  id: "pod-traffic-endpoint-names",
  instantiate: (di): EndpointNames => {
    const podStore = di.inject(podStoreInjectable);
    const serviceStore = di.inject(serviceStoreInjectable);
    const nodeStore = di.inject(nodeStoreInjectable);

    return computed(() =>
      buildEndpointNames({ pods: podStore.items, services: serviceStore.items, nodes: nodeStore.items }),
    );
  },
});

export default endpointNamesInjectable;
