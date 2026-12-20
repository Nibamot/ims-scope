/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { isConnection, outcomeOf } from "./format";

import type { TrafficEndpoint, TrafficEntry } from "../../../../common/terminal/pod-traffic";
import type { MapEdge, MapNode, NodeHealth } from "../../../../features/helm-release-map/common/resource-graph";
import type { EndpointName } from "./endpoint-names.injectable";

/**
 * Who talks to whom in a capture: a box for each Service, workload (its pods
 * together), node and address outside the cluster, and an arrow from caller
 * to callee with how its requests went.
 */

export interface ServiceMapNode extends MapNode {
  /** The node holds a pod whose traffic was captured. */
  captured: boolean;
  /** Requests it received, and how many of them failed. */
  received: number;
  failed: number;
  /** Requests it sent to itself, which are not drawn as an arrow. */
  toItself: number;
}

export interface ServiceMapEdge extends MapEdge {
  /** Requests, DNS lookups, TLS hellos and pings. */
  requests: number;
  /** TCP connections and UDP flows whose protocol is not decoded. */
  connections: number;
  errors: number;
  /** Requests that have had no answer yet. */
  pending: number;
  /** The median time to an answer, in ms: not counting connections, which last as long as they do. */
  medianMs?: number;
  /** The protocols of its requests, such as HTTP/1 and DNS. */
  protocols: string[];
}

export interface ServiceMap {
  nodes: ServiceMapNode[];
  edges: ServiceMapEdge[];
  /** The node an endpoint is drawn in, by its id. */
  nodeIdOf: (endpoint: TrafficEndpoint) => string;
}

/** Addresses outside the cluster beyond this many share a box, the busiest kept apart. */
export const maxExternalNodes = 20;

export const otherAddressesId = "external:other";

const apiVersionOfKind: Partial<Record<string, string>> = {
  Pod: "v1",
  Service: "v1",
  Node: "v1",
  Deployment: "apps/v1",
  StatefulSet: "apps/v1",
  DaemonSet: "apps/v1",
  ReplicaSet: "apps/v1",
  Job: "batch/v1",
};

interface NodeKey {
  id: string;
  kind: string;
  name: string;
  namespace?: string;
  /** For a pod's endpoint, the pod. */
  pod?: string;
}

/** The box an address belongs in, before addresses outside the cluster are counted. */
function keyOf({ ip }: TrafficEndpoint, names: Map<string, EndpointName>): NodeKey {
  const name = names.get(ip);

  if (name?.kind === "Pod" && name.workload) {
    const { kind, name: workload } = name.workload;

    return {
      id: `${kind}/${name.namespace}/${workload}`,
      kind,
      name: workload,
      namespace: name.namespace,
      pod: name.name,
    };
  }

  if (name) {
    return {
      id: `${name.kind}/${name.namespace ?? ""}/${name.name}`,
      kind: name.kind,
      name: name.name,
      namespace: name.namespace,
      pod: name.kind === "Pod" ? name.name : undefined,
    };
  }

  const loopback = ip === "::1" || ip.startsWith("127.");

  return { id: loopback ? "external:localhost" : `ip:${ip}`, kind: "Address", name: loopback ? "localhost" : ip };
}

const median = (values: number[]) => {
  if (values.length === 0) {
    return undefined;
  }

  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);

  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

const healthOf = (requests: number, errors: number): NodeHealth | undefined => {
  if (requests === 0) {
    return undefined;
  }

  if (errors === 0) {
    return "ok";
  }

  return errors * 2 >= requests ? "error" : "warning";
};

export function buildServiceMap(entries: TrafficEntry[], names: Map<string, EndpointName>): ServiceMap {
  const keyCache = new Map<string, NodeKey>();
  const cachedKey = (endpoint: TrafficEndpoint) => {
    let key = keyCache.get(endpoint.ip);

    if (!key) {
      key = keyOf(endpoint, names);
      keyCache.set(endpoint.ip, key);
    }

    return key;
  };

  // Addresses outside the cluster: a box each for the busiest, one for the rest.
  const addressRequests = new Map<string, number>();
  const hostOfAddress = new Map<string, Map<string, number>>();

  for (const entry of entries) {
    for (const endpoint of [entry.client, entry.server]) {
      const key = cachedKey(endpoint);

      if (key.id.startsWith("ip:")) {
        addressRequests.set(key.id, (addressRequests.get(key.id) ?? 0) + 1);
      }
    }

    // Name an address by the host it was asked for, when it was.
    const host = entry.serverName ?? entry.host;
    const server = cachedKey(entry.server);

    if (host && server.id.startsWith("ip:")) {
      const hosts = hostOfAddress.get(server.id) ?? new Map<string, number>();

      hosts.set(host, (hosts.get(host) ?? 0) + 1);
      hostOfAddress.set(server.id, hosts);
    }
  }

  const keptAddresses = new Set(
    [...addressRequests.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, maxExternalNodes)
      .map(([id]) => id),
  );

  const nodeIdOf = (endpoint: TrafficEndpoint) => {
    const { id } = cachedKey(endpoint);

    return id.startsWith("ip:") && !keptAddresses.has(id) ? otherAddressesId : id;
  };

  const nodes = new Map<string, ServiceMapNode & { podNames: Set<string> }>();
  const capturedPods = new Set(entries.flatMap((entry) => entry.capturedIn ?? []));

  const nodeFor = (endpoint: TrafficEndpoint) => {
    const id = nodeIdOf(endpoint);
    const key = cachedKey(endpoint);
    let node = nodes.get(id);

    if (!node) {
      const host = [...(hostOfAddress.get(id)?.entries() ?? [])].sort((a, b) => b[1] - a[1])[0]?.[0];

      node = {
        id,
        kind: id === otherAddressesId ? "Addresses" : key.kind,
        apiVersion: apiVersionOfKind[key.kind] ?? "",
        name: id === otherAddressesId ? "Other addresses" : host ? `${host} (${key.name})` : key.name,
        namespace: id === otherAddressesId ? undefined : key.namespace,
        captured: false,
        received: 0,
        failed: 0,
        toItself: 0,
        podNames: new Set(),
      };
      nodes.set(id, node);
    }

    if (key.pod && id !== otherAddressesId) {
      node.podNames.add(key.pod);
      node.captured ||= capturedPods.has(key.pod);
    }

    return node;
  };

  const edges = new Map<string, ServiceMapEdge & { durations: number[]; protocolSet: Set<string> }>();

  for (const entry of entries) {
    const from = nodeFor(entry.client);
    const to = nodeFor(entry.server);
    const outcome = outcomeOf(entry);

    to.received++;

    if (outcome === "error") {
      to.failed++;
    }

    if (from.id === to.id) {
      from.toItself++;
      continue;
    }

    const id = `${from.id}\n${to.id}`;
    let edge = edges.get(id);

    if (!edge) {
      edge = {
        from: from.id,
        to: to.id,
        requests: 0,
        connections: 0,
        errors: 0,
        pending: 0,
        protocols: [],
        durations: [],
        protocolSet: new Set(),
      };
      edges.set(id, edge);
    }

    if (isConnection(entry)) {
      edge.connections++;
    } else {
      edge.requests++;
    }

    edge.protocolSet.add(entry.protocol);

    if (outcome === "error") {
      edge.errors++;
    } else if (outcome === "pending") {
      edge.pending++;
    }

    if (entry.durationMs !== undefined && !isConnection(entry)) {
      edge.durations.push(entry.durationMs);
    }
  }

  return {
    nodes: [...nodes.values()].map(({ podNames, ...node }) => ({
      ...node,
      health: healthOf(node.received, node.failed),
      state: node.received > 0 ? `${node.received} in${node.failed ? `, ${node.failed} failed` : ""}` : undefined,
      pods: [...podNames].sort().map((name) => ({ name, namespace: node.namespace })),
    })),
    edges: [...edges.values()].map(({ durations, protocolSet, ...edge }) => ({
      ...edge,
      medianMs: median(durations),
      protocols: [...protocolSet].sort(),
    })),
    nodeIdOf,
  };
}

/**
 * The column of each node: callers left of what they call. Nodes nothing
 * calls start a column each walk, the captured ones first when every node is
 * called by another (a cycle).
 */
export function serviceMapColumns(map: Pick<ServiceMap, "nodes" | "edges">): Map<string, number> {
  const outgoing = new Map<string, string[]>();
  const called = new Set<string>();

  for (const { from, to } of map.edges) {
    outgoing.set(from, [...(outgoing.get(from) ?? []), to]);
    called.add(to);
  }

  const columns = new Map<string, number>();
  const walk = (starts: string[]) => {
    const queue = starts.filter((id) => !columns.has(id));

    queue.forEach((id) => columns.set(id, 0));

    while (queue.length > 0) {
      const id = queue.shift()!;

      for (const next of outgoing.get(id) ?? []) {
        if (!columns.has(next)) {
          columns.set(next, columns.get(id)! + 1);
          queue.push(next);
        }
      }
    }
  };

  walk(map.nodes.filter((node) => !called.has(node.id)).map((node) => node.id));

  // What is left is in cycles: start from a captured node, else any.
  for (const node of [...map.nodes].sort((a, b) => Number(b.captured) - Number(a.captured))) {
    if (!columns.has(node.id)) {
      walk([node.id]);
    }
  }

  return columns;
}

/** Part of the map the list can be narrowed to: one box, or one arrow. */
export type ServiceMapSelection = { node: string; label: string } | { from: string; to: string; label: string };

export function matchesServiceMapSelection(
  entry: TrafficEntry,
  selection: ServiceMapSelection,
  nodeIdOf: ServiceMap["nodeIdOf"],
): boolean {
  const from = nodeIdOf(entry.client);
  const to = nodeIdOf(entry.server);

  return "node" in selection
    ? from === selection.node || to === selection.node
    : from === selection.from && to === selection.to;
}
