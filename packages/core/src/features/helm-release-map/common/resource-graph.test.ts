/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { buildResourceGraph, layoutGraph, nodeId, podState, podsOwnedBy } from "./resource-graph";

import type { MapResource } from "./resource-graph";

const resource = (kind: string, name: string, rest: Partial<MapResource> = {}): MapResource => ({
  kind,
  apiVersion: "v1",
  ...rest,
  metadata: { name, namespace: "shop", ...rest.metadata },
});

const deployment = resource("Deployment", "web", {
  metadata: { name: "web", uid: "deploy-uid" },
  spec: {
    replicas: 2,
    selector: { matchLabels: { app: "web" } },
    template: {
      metadata: { labels: { app: "web", tier: "front" } },
      spec: {
        serviceAccountName: "web",
        imagePullSecrets: [{ name: "registry" }],
        volumes: [
          { name: "config", configMap: { name: "web-config" } },
          { name: "data", persistentVolumeClaim: { claimName: "web-data" } },
        ],
        containers: [
          {
            name: "web",
            env: [{ name: "PASSWORD", valueFrom: { secretKeyRef: { name: "web-secret", key: "password" } } }],
            envFrom: [{ configMapRef: { name: "web-env" } }],
          },
        ],
      },
    },
  },
  status: { readyReplicas: 1 },
});

const release: MapResource[] = [
  deployment,
  resource("Service", "web", { spec: { selector: { app: "web" } } }),
  resource("Service", "other", { spec: { selector: { app: "other" } } }),
  resource("Ingress", "web", {
    spec: {
      tls: [{ secretName: "web-tls" }],
      rules: [{ http: { paths: [{ backend: { service: { name: "web", port: { number: 80 } } } }] } }],
    },
  }),
  resource("ConfigMap", "web-config"),
  resource("ConfigMap", "web-env"),
  resource("ConfigMap", "unused"),
  resource("Secret", "web-secret"),
  resource("Secret", "web-tls"),
  resource("Secret", "registry"),
  resource("PersistentVolumeClaim", "web-data"),
  resource("ServiceAccount", "web"),
  resource("HorizontalPodAutoscaler", "web", { spec: { scaleTargetRef: { kind: "Deployment", name: "web" } } }),
  resource("PodDisruptionBudget", "web", { spec: { selector: { matchLabels: { tier: "front" } } } }),
  resource("RoleBinding", "web", {
    roleRef: { kind: "Role", name: "web" },
    subjects: [{ kind: "ServiceAccount", name: "web" }],
  } as Partial<MapResource>),
  resource("Role", "web"),
  resource("ClusterRole", "web-reader", { metadata: { name: "web-reader", namespace: undefined } }),
  resource("ClusterRoleBinding", "web-reader", {
    metadata: { name: "web-reader", namespace: undefined },
    roleRef: { kind: "ClusterRole", name: "web-reader" },
    subjects: [{ kind: "ServiceAccount", name: "web", namespace: "shop" }],
  } as Partial<MapResource>),
];

const id = (kind: string, name: string, namespace: string | undefined = "shop") => nodeId(kind, namespace, name);

const pod = (name: string, owner: string, status: MapResource["status"] = { phase: "Running" }): MapResource => ({
  kind: undefined as unknown as string,
  apiVersion: undefined as unknown as string,
  metadata: { name, namespace: "shop", ownerReferences: [{ uid: owner }] },
  status,
});

describe("buildResourceGraph", () => {
  const graph = buildResourceGraph(release);
  const targets = (from: string) =>
    graph.edges
      .filter((edge) => edge.from === from)
      .map((edge) => edge.to)
      .sort();

  it("links a workload to what its pod template refers to", () => {
    expect(targets(id("Deployment", "web"))).toEqual(
      [
        id("ConfigMap", "web-config"),
        id("ConfigMap", "web-env"),
        id("PersistentVolumeClaim", "web-data"),
        id("Secret", "registry"),
        id("Secret", "web-secret"),
        id("ServiceAccount", "web"),
      ].sort(),
    );
  });

  it("links services by selector, and ingresses to their services and TLS secrets", () => {
    expect(targets(id("Service", "web"))).toEqual([id("Deployment", "web")]);
    expect(targets(id("Service", "other"))).toEqual([]);
    expect(targets(id("Ingress", "web"))).toEqual([id("Secret", "web-tls"), id("Service", "web")]);
  });

  it("links autoscalers, disruption budgets and role bindings", () => {
    expect(targets(id("HorizontalPodAutoscaler", "web"))).toEqual([id("Deployment", "web")]);
    expect(targets(id("PodDisruptionBudget", "web"))).toEqual([id("Deployment", "web")]);
    expect(targets(id("RoleBinding", "web"))).toEqual([id("Role", "web"), id("ServiceAccount", "web")]);
    expect(targets(nodeId("ClusterRoleBinding", undefined, "web-reader"))).toEqual([
      nodeId("ClusterRole", undefined, "web-reader"),
      id("ServiceAccount", "web"),
    ]);
  });

  it("gives workloads their readiness", () => {
    expect(graph.nodes.find((node) => node.id === id("Deployment", "web"))).toMatchObject({
      state: "1/2 ready",
      health: "warning",
    });
  });

  it("leaves out the state of a workload or pod known only from its manifest", () => {
    const { nodes } = buildResourceGraph([{ ...deployment, status: undefined }, resource("Pod", "bare")]);

    expect(nodes.map(({ state, health }) => ({ state, health }))).toEqual([{}, {}]);
  });

  it("puts the pods of a workload on its node, with their state", () => {
    const withPods = buildResourceGraph(
      release,
      new Map([
        [
          id("Deployment", "web"),
          [pod("web-b", "rs-uid"), pod("web-a", "rs-uid", { phase: "Pending" }), pod("web-c", "rs-uid")],
        ],
      ]),
    );

    expect(withPods.nodes.find((node) => node.id === id("Deployment", "web"))?.pods).toEqual([
      { name: "web-a", namespace: "shop", state: "Pending", health: "warning" },
      { name: "web-b", namespace: "shop", state: "Running", health: "ok" },
      { name: "web-c", namespace: "shop", state: "Running", health: "ok" },
    ]);
    expect(withPods.nodes.some((node) => node.kind === "Pod")).toBe(false);
    expect(withPods.edges).toEqual(graph.edges);
  });
});

describe("podsOwnedBy", () => {
  it("finds the pods of a deployment through its replica sets, and leaves out others with the same labels", () => {
    const replicaSets = [
      resource("ReplicaSet", "web-1", {
        metadata: { name: "web-1", uid: "rs-1", ownerReferences: [{ uid: "deploy-uid" }] },
      }),
      resource("ReplicaSet", "web-2", {
        metadata: { name: "web-2", uid: "rs-2", ownerReferences: [{ uid: "deploy-uid" }] },
      }),
      resource("ReplicaSet", "stray", {
        metadata: { name: "stray", uid: "rs-x", ownerReferences: [{ uid: "other" }] },
      }),
    ];
    const pods = [pod("a", "rs-1"), pod("b", "rs-2"), pod("c", "rs-x"), pod("d", "deploy-uid")];

    expect(podsOwnedBy(deployment, pods, replicaSets).map((found) => found.metadata.name)).toEqual(["a", "b", "d"]);
  });
});

describe("podState", () => {
  it("prefers a container's waiting reason over the phase", () => {
    expect(
      podState(
        pod("a", "x", {
          phase: "Running",
          containerStatuses: [{ ready: false, state: { waiting: { reason: "CrashLoopBackOff" } } }],
        }),
      ),
    ).toEqual({ state: "CrashLoopBackOff", health: "error" });
    expect(
      podState(pod("a", "x", { phase: "Running", containerStatuses: [{ ready: true, state: { running: {} } }] })),
    ).toEqual({ state: "Running", health: "ok" });
    expect(podState(pod("a", "x", { phase: "Pending" }))).toEqual({ state: "Pending", health: "warning" });
  });
});

describe("layoutGraph", () => {
  it("places linked nodes in columns from ingress to configuration, and lists the rest apart", () => {
    const layout = layoutGraph(buildResourceGraph(release));
    const x = (kind: string, name: string, namespace?: string) =>
      layout.nodes.find((node) => node.id === id(kind, name, namespace))?.x;

    expect(x("Ingress", "web")).toBeLessThan(x("Service", "web") ?? 0);
    expect(x("Service", "web")).toBeLessThan(x("Deployment", "web") ?? 0);
    expect(x("Deployment", "web")).toBeLessThan(x("ConfigMap", "web-config") ?? 0);
    expect(layout.unlinked.map((node) => node.name)).toEqual(["other", "unused"]);
    expect(layout.width).toBeGreaterThan(0);

    const positions = layout.nodes.map((node) => `${node.x},${node.y}`);

    expect(new Set(positions).size).toBe(positions.length);
  });

  it("puts a custom resource first, before the objects its operator created for it", () => {
    const database = resource("Database", "orders", {
      apiVersion: "example.com/v1",
      status: { currentState: "Running" },
    });
    const owner = [{ kind: "Database", name: "orders", uid: "database" }];
    const created = { createdBy: "Database orders" };
    const graph = buildResourceGraph([
      database,
      resource("StatefulSet", "orders", { ...created, metadata: { name: "orders", ownerReferences: owner } }),
      resource("Service", "orders", { ...created, metadata: { name: "orders", ownerReferences: owner } }),
    ]);
    const layout = layoutGraph(graph);
    const node = (kind: string) => layout.nodes.find((candidate) => candidate.kind === kind);

    expect(graph.edges).toEqual([
      { from: id("Database", "orders"), to: id("StatefulSet", "orders") },
      { from: id("Database", "orders"), to: id("Service", "orders") },
    ]);
    expect(node("Database")).toMatchObject({ x: 0, state: "Running" });
    expect(node("Database")?.createdBy).toBeUndefined();
    expect(node("StatefulSet")?.createdBy).toBe("Database orders");
    expect(node("Service")?.x).toBeGreaterThan(0);
  });

  it("is empty without links", () => {
    expect(layoutGraph(buildResourceGraph([resource("ConfigMap", "alone")]))).toMatchObject({
      nodes: [],
      unlinked: [{ name: "alone" }],
    });
  });
});
