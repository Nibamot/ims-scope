/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { describe, expect, it } from "vitest";
import {
  apiServerProblems,
  certificateRequestProblems,
  controlPlaneIsVisible,
  nodeProblems,
  parseKubernetesVersion,
} from "./find-component-problems";

import type { CertificateRequestShape, NodeShape } from "./find-component-problems";

const now = new Date("2026-12-14T12:00:00Z");
const v131 = { major: 1, minor: 31 };

const makeNode = (
  name: string,
  {
    conditions = [{ type: "Ready", status: "True" }],
    unschedulable = false,
    kubeletVersion = "v1.31.2",
  }: {
    conditions?: NonNullable<NonNullable<NodeShape["status"]>["conditions"]>;
    unschedulable?: boolean;
    kubeletVersion?: string;
  } = {},
): NodeShape => ({
  selfLink: `/api/v1/nodes/${name}`,
  metadata: { name },
  spec: { unschedulable },
  status: { conditions, nodeInfo: { kubeletVersion } },
});

describe("parseKubernetesVersion", () => {
  it("reads plain and distribution versions", () => {
    expect(parseKubernetesVersion("v1.31.2")).toEqual({ major: 1, minor: 31 });
    expect(parseKubernetesVersion("v1.30.4+k3s1")).toEqual({ major: 1, minor: 30 });
    expect(parseKubernetesVersion("v1.29.8-eks-a737599")).toEqual({ major: 1, minor: 29 });
    expect(parseKubernetesVersion("<unknown>")).toBeUndefined();
    expect(parseKubernetesVersion(undefined)).toBeUndefined();
  });
});

describe("nodeProblems", () => {
  it("leaves a healthy node alone", () => {
    expect(nodeProblems([makeNode("worker-1")], v131, now)).toEqual([]);
  });

  it("reports a node the kubelet says is not ready", () => {
    const [problem] = nodeProblems(
      [
        makeNode("worker-1", {
          conditions: [{ type: "Ready", status: "False", message: "container runtime is down" }],
        }),
      ],
      v131,
      now,
    );

    expect(problem).toMatchObject({
      kind: "Node",
      area: "components",
      severity: "error",
      label: "Not ready",
      summary: "Not ready: container runtime is down",
      selfLink: "/api/v1/nodes/worker-1",
    });
  });

  it("reports a kubelet that stopped reporting, with how long ago it last did", () => {
    const [problem] = nodeProblems(
      [
        makeNode("worker-1", {
          conditions: [
            {
              type: "Ready",
              status: "Unknown",
              message: "Kubelet stopped posting node status.",
              lastHeartbeatTime: "2026-12-14T11:45:00Z",
            },
          ],
        }),
      ],
      v131,
      now,
    );

    expect(problem).toMatchObject({
      severity: "error",
      label: "Kubelet not reporting",
      summary: "The kubelet last reported 15m ago: Kubelet stopped posting node status.",
    });
  });

  it("warns about pressure, an unavailable network and a cordoned node", () => {
    const problems = nodeProblems(
      [
        makeNode("worker-1", {
          unschedulable: true,
          conditions: [
            { type: "Ready", status: "True" },
            { type: "DiskPressure", status: "True", message: "kubelet has disk pressure" },
            { type: "MemoryPressure", status: "False" },
            { type: "NetworkUnavailable", status: "True", message: "no CNI configured" },
          ],
        }),
      ],
      v131,
      now,
    );

    expect(problems.map(({ severity, label }) => [severity, label])).toEqual([
      ["warning", "Disk pressure"],
      ["error", "Network unavailable"],
      ["warning", "Cordoned"],
    ]);
  });

  it("flags a kubelet newer than the API server, or more than three minor versions older", () => {
    const problems = nodeProblems(
      [
        makeNode("new", { kubeletVersion: "v1.32.0" }),
        makeNode("old", { kubeletVersion: "v1.27.9" }),
        makeNode("supported", { kubeletVersion: "v1.28.3" }),
      ],
      v131,
      now,
    );

    expect(problems.map(({ name, severity, label }) => [name, severity, label])).toEqual([
      ["new", "error", "Kubelet too new"],
      ["old", "warning", "Kubelet too old"],
    ]);
  });

  it("skips the version check when the API server version is unknown", () => {
    expect(nodeProblems([makeNode("new", { kubeletVersion: "v1.40.0" })], undefined, now)).toEqual([]);
  });
});

describe("apiServerProblems", () => {
  it("reports each failing readiness check", () => {
    const body = [
      "[+]ping ok",
      "[+]log ok",
      "[-]etcd failed: reason withheld",
      "[+]poststarthook/start-kube-aggregator-informers ok",
      "[-]informer-sync failed",
      "readyz check failed",
    ].join("\n");

    expect(apiServerProblems(500, body).map(({ name, summary }) => [name, summary])).toEqual([
      ["etcd", "The readiness check etcd fails: reason withheld"],
      ["informer-sync", "The readiness check informer-sync fails."],
    ]);
  });

  it("finds nothing when every check passes", () => {
    expect(apiServerProblems(200, "[+]ping ok\n[+]etcd ok\nreadyz check passed")).toEqual([]);
  });

  it("still reports a failing status whose output names no check", () => {
    const [problem] = apiServerProblems(503, "service unavailable");

    expect(problem).toMatchObject({ kind: "API server", severity: "error", label: "Not ready" });
    expect(problem.summary).toContain("HTTP 503");
  });
});

describe("certificateRequestProblems", () => {
  const request = (
    name: string,
    signerName: string,
    creationTimestamp: string,
    conditions: { type: string }[] = [],
    username = "system:node:worker-1",
  ): CertificateRequestShape => ({
    metadata: { name, creationTimestamp },
    spec: { signerName, username },
    status: { conditions },
  });

  it("groups old pending kubelet requests per kind of certificate", () => {
    const problems = certificateRequestProblems(
      [
        request("csr-1", "kubernetes.io/kubelet-serving", "2026-12-14T10:00:00Z"),
        request("csr-2", "kubernetes.io/kubelet-serving", "2026-12-14T11:00:00Z", [], "system:node:worker-2"),
        // Too recent to need anyone
        request("csr-3", "kubernetes.io/kubelet-serving", "2026-12-14T11:58:00Z"),
        // Already decided
        request("csr-4", "kubernetes.io/kubelet-serving", "2026-12-14T09:00:00Z", [{ type: "Approved" }]),
        request("csr-5", "kubernetes.io/kubelet-serving", "2026-12-14T09:00:00Z", [{ type: "Denied" }]),
        // Not a kubelet certificate
        request("csr-6", "example.com/custom", "2026-12-14T09:00:00Z"),
      ],
      now,
    );

    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({
      kind: "CertificateSigningRequest",
      severity: "warning",
      label: "Awaiting approval",
    });
    expect(problems[0].summary).toBe(
      "2 Kubelet serving certificate request(s) waiting for approval, the oldest for 120m: system:node:worker-1, system:node:worker-2",
    );
  });
});

describe("controlPlaneIsVisible", () => {
  it("recognises the control plane pods of kubeadm-style clusters", () => {
    expect(
      controlPlaneIsVisible([{ metadata: { labels: { component: "kube-apiserver", tier: "control-plane" } } }]),
    ).toBe(true);
    expect(controlPlaneIsVisible([{ metadata: { labels: { "k8s-app": "kube-dns" } } }, { metadata: {} }])).toBe(false);
  });
});
