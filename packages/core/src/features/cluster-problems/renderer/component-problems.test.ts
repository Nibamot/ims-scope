/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { Pod } from "@nibamot/kube-object";
import { describe, expect, it } from "vitest";
import { componentProblemsAndNotes } from "./component-problems";

import type { NodeShape } from "../common/find-component-problems";
import type { ClusterComponents } from "./load-cluster-components.injectable";

const now = new Date("2026-12-14T12:00:00Z");

const node: NodeShape = {
  selfLink: "/api/v1/nodes/worker-1",
  metadata: { name: "worker-1" },
  status: { conditions: [{ type: "Ready", status: "True" }], nodeInfo: { kubeletVersion: "v1.32.0" } },
};

const corednsPod = new Pod({
  apiVersion: "v1",
  kind: "Pod",
  metadata: {
    name: "coredns-abc",
    namespace: "kube-system",
    uid: "coredns-uid",
    resourceVersion: "1",
    selfLink: "/api/v1/namespaces/kube-system/pods/coredns-abc",
    labels: { "k8s-app": "kube-dns" },
  },
  spec: { containers: [{ name: "coredns", image: "coredns:1.11" }] },
  status: {
    phase: "Running",
    conditions: [{ type: "Ready", status: "False", lastProbeTime: 0, lastTransitionTime: "" }],
    containerStatuses: [
      {
        name: "coredns",
        ready: false,
        restartCount: 3,
        image: "coredns:1.11",
        imageID: "",
        state: { waiting: { reason: "CrashLoopBackOff" } },
        lastState: { terminated: { exitCode: 1, reason: "Error", startedAt: "", finishedAt: "2026-12-14T11:59:00Z" } },
      },
    ],
  },
} as unknown as ConstructorParameters<typeof Pod>[0]);

describe("componentProblemsAndNotes", () => {
  it("checks only the nodes until the components are first read", () => {
    const { problems, notes } = componentProblemsAndNotes([node], undefined, now);

    // Without the API server version there is no version skew to judge
    expect(problems).toEqual([]);
    expect(notes).toEqual([]);
  });

  it("combines the nodes, kube-system, the API server and the version skew", () => {
    const components: ClusterComponents = {
      apiServerVersion: "v1.31.2",
      kubeSystem: { status: "ok", value: { pods: [corednsPod], deployments: [], daemonSets: [], events: [] } },
      readyz: { status: "ok", value: { httpStatus: 500, body: "[-]etcd failed: reason withheld" } },
      certificateRequests: { status: "ok", value: [] },
    };
    const { problems, notes } = componentProblemsAndNotes([node], components, now);

    expect(problems.map(({ kind, name, label }) => [kind, name, label])).toEqual([
      ["API server", "etcd", "Check failing"],
      ["Node", "worker-1", "Kubelet too new"],
      ["Pod", "coredns-abc", "Crash loop: coredns"],
    ]);
    // No control plane pods: a managed cluster
    expect(notes).toEqual([expect.stringContaining("Control plane")]);
  });

  it("says what the user may not see instead of reporting it as a problem", () => {
    const components: ClusterComponents = {
      kubeSystem: { status: "forbidden" },
      readyz: { status: "forbidden" },
      certificateRequests: { status: "failed", error: "HTTP 500" },
    };
    const { problems, notes } = componentProblemsAndNotes([], components, now);

    expect(problems).toEqual([]);
    expect(notes).toEqual([
      "Pods in kube-system: not visible with your permissions.",
      "API server checks (/readyz): not visible with your permissions.",
      "Kubelet certificate requests: could not be read (HTTP 500).",
    ]);
  });
});
