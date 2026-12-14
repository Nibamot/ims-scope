/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { formatDuration } from "@nibamot/utilities";

import type { Problem } from "./problem";

interface NodeConditionShape {
  type: string;
  status: string;
  reason?: string;
  message?: string;
  lastHeartbeatTime?: string;
}

/** The fields of a Node the rules read, so tests can pass plain objects. */
export interface NodeShape {
  selfLink: string;
  metadata: { name: string };
  spec?: { unschedulable?: boolean };
  status?: { conditions?: NodeConditionShape[]; nodeInfo?: { kubeletVersion?: string } };
}

export interface CertificateRequestShape {
  metadata: { name: string; creationTimestamp?: string };
  spec: { signerName: string; username?: string };
  status?: { conditions?: { type: string }[] };
}

const nodeProblem = (node: NodeShape, severity: Problem["severity"], label: string, summary: string): Problem => ({
  key: `Node//${node.metadata.name}/${label}`,
  area: "components",
  severity,
  kind: "Node",
  name: node.metadata.name,
  label,
  summary,
  selfLink: node.selfLink,
});

const pressureLabels: Record<string, string> = {
  MemoryPressure: "Memory pressure",
  DiskPressure: "Disk pressure",
  PIDPressure: "PID pressure",
};

export interface KubernetesVersion {
  major: number;
  minor: number;
}

/** Reads "v1.31.2", "v1.31.2+k3s1" or "v1.31.2-eks-1234". */
export function parseKubernetesVersion(version: string | undefined): KubernetesVersion | undefined {
  const match = /^v?(\d+)\.(\d+)/.exec(version ?? "");

  return match ? { major: Number(match[1]), minor: Number(match[2]) } : undefined;
}

/** Kubernetes supports a kubelet up to three minor versions older than the API server, and none newer. */
export const supportedKubeletSkew = 3;

function kubeletSkewProblem(node: NodeShape, apiServer: KubernetesVersion | undefined): Problem | undefined {
  const kubeletVersion = node.status?.nodeInfo?.kubeletVersion;
  const kubelet = parseKubernetesVersion(kubeletVersion);

  if (!apiServer || !kubelet || kubelet.major !== apiServer.major) {
    return undefined;
  }

  const behind = apiServer.minor - kubelet.minor;
  const server = `${apiServer.major}.${apiServer.minor}`;

  if (behind < 0) {
    return nodeProblem(
      node,
      "error",
      "Kubelet too new",
      `The kubelet (${kubeletVersion}) is newer than the API server (${server}), which Kubernetes does not support.`,
    );
  }

  if (behind > supportedKubeletSkew) {
    return nodeProblem(
      node,
      "warning",
      "Kubelet too old",
      `The kubelet (${kubeletVersion}) is ${behind} minor versions behind the API server (${server}); at most ${supportedKubeletSkew} are supported.`,
    );
  }

  return undefined;
}

/** What the conditions of each node, which its kubelet reports, say about it. */
export function nodeProblems(nodes: NodeShape[], apiServer: KubernetesVersion | undefined, now: Date): Problem[] {
  return nodes.flatMap((node) => {
    const problems: Problem[] = [];
    const conditions = node.status?.conditions ?? [];
    const ready = conditions.find(({ type }) => type === "Ready");

    if (ready?.status === "False") {
      problems.push(
        nodeProblem(
          node,
          "error",
          "Not ready",
          `Not ready: ${ready.message || ready.reason || "the kubelet reports the node is not ready"}`,
        ),
      );
    } else if (ready?.status === "Unknown") {
      const heartbeat = Date.parse(ready.lastHeartbeatTime ?? "");
      const since = Number.isNaN(heartbeat) ? "" : ` ${formatDuration(now.getTime() - heartbeat)} ago`;

      problems.push(
        nodeProblem(
          node,
          "error",
          "Kubelet not reporting",
          `The kubelet last reported${since}${ready.message ? `: ${ready.message}` : "."}`,
        ),
      );
    }

    for (const condition of conditions) {
      if (condition.status !== "True") {
        continue;
      }

      if (condition.type === "NetworkUnavailable") {
        problems.push(
          nodeProblem(node, "error", "Network unavailable", condition.message || "The node network is not configured."),
        );
      } else if (pressureLabels[condition.type]) {
        problems.push(
          nodeProblem(
            node,
            "warning",
            pressureLabels[condition.type],
            condition.message || `The kubelet reports ${condition.type}.`,
          ),
        );
      }
    }

    if (node.spec?.unschedulable) {
      problems.push(
        nodeProblem(node, "warning", "Cordoned", "Scheduling is disabled on this node, so no new pods land on it."),
      );
    }

    const skew = kubeletSkewProblem(node, apiServer);

    if (skew) {
      problems.push(skew);
    }

    return problems;
  });
}

const failedCheck = /^\[-\]([^\s]+) failed(?::\s*(.*))?$/;

/**
 * Reads the output of `/readyz?verbose`, a line per check such as `[+]ping ok` or
 * `[-]etcd failed: reason withheld`, into a problem per failing check.
 */
export function apiServerProblems(httpStatus: number, body: string): Problem[] {
  const failing = body
    .split("\n")
    .map((line) => failedCheck.exec(line.trim()))
    .filter((match): match is RegExpExecArray => Boolean(match));

  const problems = failing.map(
    ([, check, reason]): Problem => ({
      key: `API server//readyz/${check}`,
      area: "components",
      severity: "error",
      kind: "API server",
      name: check,
      label: "Check failing",
      summary: reason ? `The readiness check ${check} fails: ${reason}` : `The readiness check ${check} fails.`,
    }),
  );

  if (problems.length === 0 && httpStatus !== 200) {
    problems.push({
      key: "API server//readyz",
      area: "components",
      severity: "error",
      kind: "API server",
      name: "readyz",
      label: "Not ready",
      summary: `The API server reports that it is not ready (HTTP ${httpStatus}).`,
    });
  }

  return problems;
}

const kubeletSigners: Record<string, string> = {
  "kubernetes.io/kubelet-serving": "Kubelet serving certificate",
  "kubernetes.io/kube-apiserver-client-kubelet": "Kubelet client certificate",
};

/** Kubelet requests normally get approved within moments; one waiting this long needs someone. */
export const pendingRequestGraceMs = 5 * 60 * 1000;

const isDecided = (request: CertificateRequestShape) =>
  (request.status?.conditions ?? []).some(({ type }) => type === "Approved" || type === "Denied" || type === "Failed");

/**
 * Kubelet certificate requests nobody approved, one problem per kind of certificate. A pending
 * client certificate keeps a node from joining; a pending serving certificate breaks
 * `kubectl logs`, `exec` and metrics on that node.
 */
export function certificateRequestProblems(requests: CertificateRequestShape[], now: Date): Problem[] {
  return Object.entries(kubeletSigners).flatMap(([signer, what]) => {
    const waiting = requests.filter((request) => {
      const created = Date.parse(request.metadata.creationTimestamp ?? "");

      return (
        request.spec.signerName === signer &&
        !isDecided(request) &&
        !Number.isNaN(created) &&
        now.getTime() - created >= pendingRequestGraceMs
      );
    });

    if (waiting.length === 0) {
      return [];
    }

    const oldest = Math.min(...waiting.map((request) => Date.parse(request.metadata.creationTimestamp ?? "")));
    const requesters = [...new Set(waiting.map((request) => request.spec.username).filter(Boolean))].sort();

    return [
      {
        key: `CertificateSigningRequest//${signer}`,
        area: "components",
        severity: "warning",
        kind: "CertificateSigningRequest",
        name: signer,
        label: "Awaiting approval",
        summary:
          `${waiting.length} ${what} request(s) waiting for approval, the oldest for ${formatDuration(now.getTime() - oldest)}` +
          (requesters.length > 0 ? `: ${requesters.join(", ")}` : "."),
      },
    ];
  });
}

/** Whether the control plane runs as pods the user can see: not on a managed cluster such as EKS or GKE. */
export function controlPlaneIsVisible(pods: { metadata: { labels?: Partial<Record<string, string>> } }[]): boolean {
  return pods.some(
    ({ metadata: { labels = {} } }) => labels.component === "kube-apiserver" || labels.tier === "control-plane",
  );
}
