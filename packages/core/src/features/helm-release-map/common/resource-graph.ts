/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

/** The parts of a Kubernetes object the map reads. Everything is optional, since the objects come in as raw JSON. */
export interface MapResource {
  kind: string;
  apiVersion: string;
  metadata: {
    name: string;
    namespace?: string;
    uid?: string;
    labels?: Partial<Record<string, string>>;
    ownerReferences?: { uid?: string; kind?: string; name?: string }[];
    deletionTimestamp?: string;
  };
  spec?: any;
  status?: any;
  /**
   * Set on an object that is not in the release's manifest but owned, directly or not, by one that is,
   * such as a StatefulSet an operator created for a custom resource of the release: its owner, as
   * "Kind name".
   */
  createdBy?: string;
}

export type NodeHealth = "ok" | "warning" | "error";

export interface MapNode {
  id: string;
  kind: string;
  apiVersion: string;
  name: string;
  namespace?: string;
  /** A short state, such as "2/3 ready" for a workload or "CrashLoopBackOff" for a pod. */
  state?: string;
  health?: NodeHealth;
  /** For a workload, its live pods. */
  pods?: PodSummary[];
  /** The owner of an object that the release does not contain itself, as "Kind name". */
  createdBy?: string;
}

export interface PodSummary {
  name: string;
  namespace?: string;
  state?: string;
  health?: NodeHealth;
}

/** `from` uses, routes to, or owns `to`. */
export interface MapEdge {
  from: string;
  to: string;
}

export interface ResourceGraph {
  nodes: MapNode[];
  edges: MapEdge[];
}

export const workloadKinds = ["Deployment", "StatefulSet", "DaemonSet", "ReplicaSet", "Job", "CronJob"];

/** The workload kinds whose pods the map looks up. A CronJob's pods belong to short-lived Jobs, so it has none. */
export const podOwningKinds = ["Deployment", "StatefulSet", "DaemonSet", "ReplicaSet", "Job"];

export const nodeId = (kind: string, namespace: string | undefined, name: string) =>
  `${kind}/${namespace ?? ""}/${name}`;

const idOf = (resource: MapResource) => nodeId(resource.kind, resource.metadata.namespace, resource.metadata.name);

/** The pod template of a workload, or the pod itself. */
export function podTemplate(resource: MapResource): { labels: Partial<Record<string, string>>; spec: any } | undefined {
  if (resource.kind === "Pod") return { labels: resource.metadata.labels ?? {}, spec: resource.spec };

  const template = resource.kind === "CronJob" ? resource.spec?.jobTemplate?.spec?.template : resource.spec?.template;

  if (!workloadKinds.includes(resource.kind) || !template) return undefined;

  return { labels: template.metadata?.labels ?? {}, spec: template.spec };
}

const matches = (selector: Record<string, string> | undefined, labels: Partial<Record<string, string>>) => {
  const entries = Object.entries(selector ?? {});

  return entries.length > 0 && entries.every(([key, value]) => labels[key] === value);
};

/** The names of the objects of each kind a pod spec refers to. */
export function podSpecReferences(spec: any): { kind: string; name: string }[] {
  const references: { kind: string; name: string }[] = [];
  const add = (kind: string, name: unknown) => {
    if (typeof name === "string" && name) references.push({ kind, name });
  };

  for (const volume of spec?.volumes ?? []) {
    add("ConfigMap", volume.configMap?.name);
    add("Secret", volume.secret?.secretName);
    add("PersistentVolumeClaim", volume.persistentVolumeClaim?.claimName);

    for (const source of volume.projected?.sources ?? []) {
      add("ConfigMap", source.configMap?.name);
      add("Secret", source.secret?.name);
    }
  }

  for (const container of [...(spec?.containers ?? []), ...(spec?.initContainers ?? [])]) {
    for (const env of container.env ?? []) {
      add("ConfigMap", env.valueFrom?.configMapKeyRef?.name);
      add("Secret", env.valueFrom?.secretKeyRef?.name);
    }

    for (const envFrom of container.envFrom ?? []) {
      add("ConfigMap", envFrom.configMapRef?.name);
      add("Secret", envFrom.secretRef?.name);
    }
  }

  for (const pullSecret of spec?.imagePullSecrets ?? []) add("Secret", pullSecret.name);

  add("ServiceAccount", spec?.serviceAccountName ?? spec?.serviceAccount);

  return references;
}

/** The services an ingress routes to, and the secrets of its TLS. */
function ingressReferences(spec: any): { kind: string; name: string }[] {
  const references: { kind: string; name: string }[] = [];
  const addBackend = (backend: any) => {
    const name = backend?.service?.name ?? backend?.serviceName;

    if (typeof name === "string") references.push({ kind: "Service", name });
  };

  addBackend(spec?.defaultBackend ?? spec?.backend);

  for (const rule of spec?.rules ?? []) {
    for (const path of rule.http?.paths ?? []) addBackend(path.backend);
  }

  for (const tls of spec?.tls ?? []) {
    if (typeof tls.secretName === "string") references.push({ kind: "Secret", name: tls.secretName });
  }

  return references;
}

function workloadState(resource: MapResource): Pick<MapNode, "state" | "health"> {
  const { kind, spec, status } = resource;

  // Without a status the object is only known from its manifest, so its readiness is unknown, not zero.
  if (!status && kind !== "CronJob") return {};

  const readiness = (ready: number, desired: number) => ({
    state: `${ready}/${desired} ready`,
    health: (ready >= desired ? "ok" : ready > 0 ? "warning" : "error") as NodeHealth,
  });

  switch (kind) {
    case "Deployment":
    case "StatefulSet":
    case "ReplicaSet":
      return readiness(status?.readyReplicas ?? 0, spec?.replicas ?? 1);
    case "DaemonSet":
      return readiness(status?.numberReady ?? 0, status?.desiredNumberScheduled ?? 0);
    case "Job":
      if ((status?.failed ?? 0) > 0 && !status?.succeeded) return { state: "Failed", health: "error" };
      if ((status?.succeeded ?? 0) > 0) return { state: "Complete", health: "ok" };

      return { state: "Running", health: "warning" };
    case "CronJob":
      return { state: spec?.suspend ? "Suspended" : spec?.schedule };
    default: {
      // A custom resource or another kind with a state of its own, such as a PVC's "Bound".
      const state = [status?.currentState, status?.phase, status?.state].find(
        (candidate) => typeof candidate === "string" && candidate,
      );

      return state ? { state } : {};
    }
  }
}

/** The state of a pod, the way the pod list shows it: a waiting or terminated container's reason wins over the phase. */
export function podState(pod: MapResource): Pick<MapNode, "state" | "health"> {
  const phase: string = pod.status?.phase ?? "Unknown";
  const containers: any[] = [...(pod.status?.initContainerStatuses ?? []), ...(pod.status?.containerStatuses ?? [])];
  const reason = containers
    .map((container) => container.state?.waiting?.reason ?? container.state?.terminated?.reason)
    .find((reason) => reason && reason !== "Completed" && reason !== "PodInitializing");

  if (pod.metadata.deletionTimestamp) return { state: "Terminating", health: "warning" };
  if (reason) return { state: reason, health: /Error|BackOff|Failed|Invalid|OOM/.test(reason) ? "error" : "warning" };
  if (phase === "Failed") return { state: phase, health: "error" };
  if (phase === "Succeeded") return { state: "Completed", health: "ok" };
  if (phase === "Running") {
    const ready = (pod.status?.containerStatuses ?? []).every((container: any) => container.ready);

    return { state: ready ? "Running" : "Running, not ready", health: ready ? "ok" : "warning" };
  }

  return { state: phase, health: "warning" };
}

/**
 * The pods of a workload among `pods`: those it owns, directly or through one of its `intermediates`
 * (the ReplicaSets of a Deployment).
 */
export function podsOwnedBy(workload: MapResource, pods: MapResource[], intermediates: MapResource[] = []) {
  const owners = new Set(
    [workload, ...intermediates.filter((intermediate) => ownedBy(intermediate, workload))]
      .map((owner) => owner.metadata.uid)
      .filter(Boolean),
  );

  return pods.filter((pod) => pod.metadata.ownerReferences?.some((reference) => owners.has(reference.uid)));
}

const ownedBy = (resource: MapResource, owner: MapResource) =>
  !!owner.metadata.uid &&
  !!resource.metadata.ownerReferences?.some((reference) => reference.uid === owner.metadata.uid);

/**
 * The map of a release: a node per resource, with the live pods of its workloads (`podsByWorkload`,
 * keyed by node id) on theirs, and an edge for each way one refers to another. Only references between nodes
 * on the map make edges.
 */
export function buildResourceGraph(
  resources: MapResource[],
  podsByWorkload: Map<string, MapResource[]> = new Map(),
): ResourceGraph {
  const nodes = new Map<string, MapNode>();
  const edges: MapEdge[] = [];
  const edgeKeys = new Set<string>();

  for (const resource of resources) {
    const { name, namespace } = resource.metadata;

    nodes.set(idOf(resource), {
      id: idOf(resource),
      kind: resource.kind,
      apiVersion: resource.apiVersion,
      name,
      namespace,
      ...(resource.createdBy ? { createdBy: resource.createdBy } : {}),
      ...(resource.kind === "Pod" && resource.status ? podState(resource) : workloadState(resource)),
    });
  }

  const addEdge = (from: string, to: string) => {
    const key = `${from}\n${to}`;

    if (from !== to && nodes.has(from) && nodes.has(to) && !edgeKeys.has(key)) {
      edgeKeys.add(key);
      edges.push({ from, to });
    }
  };

  /** A namespaced reference resolves in the namespace of the object it is in. */
  const refer = (from: MapResource, kind: string, name: string, namespace = from.metadata.namespace) => {
    addEdge(idOf(from), nodeId(kind, namespace, name));
    // A cluster-scoped target, such as a ClusterRole, has no namespace.
    addEdge(idOf(from), nodeId(kind, undefined, name));
  };

  const templates = resources
    .map((resource) => ({ resource, template: podTemplate(resource) }))
    .filter((entry): entry is { resource: MapResource; template: NonNullable<ReturnType<typeof podTemplate>> } =>
      Boolean(entry.template),
    );
  const inNamespace = (resource: MapResource) =>
    templates.filter(({ resource: other }) => other.metadata.namespace === resource.metadata.namespace);

  for (const resource of resources) {
    const { spec } = resource;

    switch (resource.kind) {
      case "Ingress":
        for (const { kind, name } of ingressReferences(spec)) refer(resource, kind, name);
        break;
      case "Service":
        for (const { resource: workload, template } of inNamespace(resource)) {
          if (matches(spec?.selector, template.labels)) addEdge(idOf(resource), idOf(workload));
        }
        break;
      case "HorizontalPodAutoscaler":
        if (spec?.scaleTargetRef?.kind) refer(resource, spec.scaleTargetRef.kind, spec.scaleTargetRef.name);
        break;
      case "PodDisruptionBudget":
      case "NetworkPolicy": {
        const selector = resource.kind === "NetworkPolicy" ? spec?.podSelector : spec?.selector;

        for (const { resource: workload, template } of inNamespace(resource)) {
          if (matches(selector?.matchLabels, template.labels)) addEdge(idOf(resource), idOf(workload));
        }
        break;
      }
      case "RoleBinding":
      case "ClusterRoleBinding": {
        const { roleRef, subjects } = resource as unknown as { roleRef?: any; subjects?: any[] };

        if (roleRef?.kind) refer(resource, roleRef.kind, roleRef.name);

        for (const subject of subjects ?? []) {
          if (subject.kind === "ServiceAccount") {
            refer(resource, "ServiceAccount", subject.name, subject.namespace ?? resource.metadata.namespace);
          }
        }
        break;
      }
    }

    const template = podTemplate(resource);

    if (template) {
      for (const { kind, name } of podSpecReferences(template.spec)) refer(resource, kind, name);
    }

    // Objects that own one another, such as the StatefulSets and Services an operator created for a custom
    // resource of the release, or a Job created by a CronJob of the release.
    for (const owner of resource.metadata.ownerReferences ?? []) {
      if (owner.kind && owner.name)
        addEdge(nodeId(owner.kind, resource.metadata.namespace, owner.name), idOf(resource));
    }
  }

  for (const [workloadId, pods] of podsByWorkload) {
    const workload = nodes.get(workloadId);

    if (!workload) continue;

    workload.pods = [...pods]
      .sort((a, b) => a.metadata.name.localeCompare(b.metadata.name))
      .map((pod) => ({ name: pod.metadata.name, namespace: pod.metadata.namespace, ...podState(pod) }));
  }

  return { nodes: [...nodes.values()], edges };
}

/** The column of each kind, from where traffic and policy enter on the left to what the pods use on the right. */
const columnOfKind: Record<string, number> = {
  Ingress: 0,
  HorizontalPodAutoscaler: 0,
  PodDisruptionBudget: 0,
  NetworkPolicy: 0,
  RoleBinding: 0,
  ClusterRoleBinding: 0,
  Service: 1,
  Deployment: 2,
  StatefulSet: 2,
  DaemonSet: 2,
  CronJob: 2,
  Job: 3,
  ReplicaSet: 3,
  Pod: 4,
  ConfigMap: 5,
  Secret: 5,
  PersistentVolumeClaim: 5,
  ServiceAccount: 5,
  Role: 5,
  ClusterRole: 5,
};

export interface LayoutOptions {
  nodeWidth: number;
  nodeHeight: number;
  columnGap: number;
  rowGap: number;
}

export const defaultLayoutOptions: LayoutOptions = { nodeWidth: 190, nodeHeight: 52, columnGap: 48, rowGap: 12 };

export interface PositionedNode extends MapNode {
  x: number;
  y: number;
}

export interface GraphLayout {
  /** The nodes with at least one edge, placed in columns. */
  nodes: PositionedNode[];
  edges: MapEdge[];
  /** The nodes with no edge, which are listed apart rather than drawn. */
  unlinked: MapNode[];
  width: number;
  height: number;
}

const kindOrder = Object.keys(columnOfKind);

const byKindThenName = (a: MapNode, b: MapNode) =>
  kindOrder.indexOf(a.kind) - kindOrder.indexOf(b.kind) || a.name.localeCompare(b.name);

/**
 * Places the linked nodes in columns by kind (or by `columnOf`, when given), leaving out empty columns, and
 * orders each column by the average position of its neighbours, a few times over, so that edges cross less.
 */
export function layoutGraph(
  graph: ResourceGraph,
  options: LayoutOptions = defaultLayoutOptions,
  columnOf?: (node: MapNode) => number,
): GraphLayout {
  const linked = new Set(graph.edges.flatMap((edge) => [edge.from, edge.to]));
  const unlinked = graph.nodes.filter((node) => !linked.has(node.id)).sort(byKindThenName);
  const nodes = graph.nodes.filter((node) => linked.has(node.id));

  if (nodes.length === 0) return { nodes: [], edges: [], unlinked, width: 0, height: 0 };

  // A kind the map knows nothing of is most likely a custom resource, whose operator owns the rest: first.
  const rank = columnOf ?? ((node: MapNode) => columnOfKind[node.kind] ?? -1);
  const ranks = [...new Set(nodes.map(rank))].sort((a, b) => a - b);
  const columns: MapNode[][] = ranks.map((r) => nodes.filter((node) => rank(node) === r).sort(byKindThenName));

  const neighbours = new Map<string, string[]>();

  for (const { from, to } of graph.edges) {
    neighbours.set(from, [...(neighbours.get(from) ?? []), to]);
    neighbours.set(to, [...(neighbours.get(to) ?? []), from]);
  }

  const position = new Map<string, number>();
  const measure = () => {
    for (const column of columns) {
      column.forEach((node, index) => position.set(node.id, (index + 0.5) / column.length));
    }
  };

  measure();

  for (let sweep = 0; sweep < 6; sweep += 1) {
    const order = sweep % 2 === 0 ? columns : [...columns].reverse();

    for (const column of order) {
      const centre = new Map(
        column.map((node, index) => {
          const around = (neighbours.get(node.id) ?? []).map((id) => position.get(id) ?? 0.5);

          return [
            node.id,
            around.length ? around.reduce((sum, p) => sum + p, 0) / around.length : (index + 0.5) / column.length,
          ];
        }),
      );

      column.sort((a, b) => (centre.get(a.id) ?? 0) - (centre.get(b.id) ?? 0) || byKindThenName(a, b));
      column.forEach((node, index) => position.set(node.id, (index + 0.5) / column.length));
    }
  }

  const { nodeWidth, nodeHeight, columnGap, rowGap } = options;
  const columnHeight = (column: MapNode[]) => column.length * nodeHeight + (column.length - 1) * rowGap;
  const height = Math.max(...columns.map(columnHeight));
  const positioned = columns.flatMap((column, columnIndex) => {
    const top = (height - columnHeight(column)) / 2;

    return column.map((node, index) => ({
      ...node,
      x: columnIndex * (nodeWidth + columnGap),
      y: top + index * (nodeHeight + rowGap),
    }));
  });

  return {
    nodes: positioned,
    edges: graph.edges,
    unlinked,
    width: columns.length * nodeWidth + (columns.length - 1) * columnGap,
    height,
  };
}

export interface EdgeGeometry {
  /** The SVG path of the edge. */
  path: string;
  /** About the middle of the edge, where a label can go. */
  labelX: number;
  labelY: number;
}

/**
 * A curve from the right edge of `source` to the left edge of `target`, or the other way when it runs
 * backwards.
 */
export function edgeGeometry(
  source: PositionedNode,
  target: PositionedNode,
  { nodeWidth, nodeHeight, columnGap, rowGap }: LayoutOptions = defaultLayoutOptions,
): EdgeGeometry {
  const forward = source.x <= target.x;
  const startX = forward ? source.x + nodeWidth : source.x;
  const endX = forward ? target.x : target.x + nodeWidth;
  const startY = source.y + nodeHeight / 2;
  const endY = target.y + nodeHeight / 2;
  const bend = Math.max(24, Math.abs(endX - startX) / 2) * (forward ? 1 : -1);

  if (forward && endX - startX > columnGap * 1.5) {
    // It skips a column: down into the gap below the lower of the two rows right after the source, along it,
    // and up right before the target, rather than through the boxes of the columns it passes.
    const lane = Math.max(startY, endY) + nodeHeight / 2 + rowGap / 2;
    const turn = columnGap / 2;

    return {
      path:
        `M ${startX} ${startY} C ${startX + turn} ${startY}, ${startX} ${lane}, ${startX + turn} ${lane} ` +
        `L ${endX - turn} ${lane} C ${endX} ${lane}, ${endX - turn} ${endY}, ${endX} ${endY}`,
      labelX: (startX + endX) / 2,
      labelY: lane,
    };
  }

  if (source.x === target.x) {
    // Neighbours in one column: loop out to the right.
    const out = source.x + nodeWidth;

    return {
      path: `M ${out} ${startY} C ${out + 32} ${startY}, ${out + 32} ${endY}, ${out} ${endY}`,
      labelX: out + 24,
      labelY: (startY + endY) / 2,
    };
  }

  return {
    path: `M ${startX} ${startY} C ${startX + bend} ${startY}, ${endX - bend} ${endY}, ${endX} ${endY}`,
    labelX: (startX + endX) / 2,
    labelY: (startY + endY) / 2,
  };
}
