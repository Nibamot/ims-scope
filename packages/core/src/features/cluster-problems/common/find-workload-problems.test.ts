/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { Pod } from "@nibamot/kube-object";
import { describe, expect, it } from "vitest";
import {
  claimProblems,
  daemonSetProblems,
  deploymentProblems,
  findWorkloadProblems,
  jobProblems,
  podProblems,
  statefulSetProblems,
} from "./find-workload-problems";
import { sortProblems } from "./problem";

import type { DiagnosisEventSource } from "../../pod-diagnosis/common/diagnose-pod";

const now = new Date("2026-12-14T12:00:00Z");
const noEvents = () => [];

const object = <T extends object>(kind: string, name: string, namespace: string, rest: T) => ({
  kind,
  selfLink: `/apis/apps/v1/namespaces/${namespace}/${kind.toLowerCase()}s/${name}`,
  metadata: { name, namespace, uid: `${name}-uid`, creationTimestamp: "2026-12-14T10:00:00Z" },
  ...rest,
});

const makePod = (name: string, namespace: string, waitingReason?: string) =>
  new Pod({
    apiVersion: "v1",
    kind: "Pod",
    metadata: {
      name,
      namespace,
      uid: `${name}-uid`,
      resourceVersion: "1",
      selfLink: `/api/v1/namespaces/${namespace}/pods/${name}`,
    },
    spec: { containers: [{ name: "app", image: "app:1" }] },
    status: {
      phase: "Running",
      conditions: [
        { type: "PodScheduled", status: "True", lastProbeTime: 0, lastTransitionTime: "" },
        { type: "Ready", status: waitingReason ? "False" : "True", lastProbeTime: 0, lastTransitionTime: "" },
      ],
      containerStatuses: [
        {
          name: "app",
          ready: !waitingReason,
          restartCount: waitingReason ? 7 : 0,
          image: "app:1",
          imageID: "",
          state: waitingReason
            ? { waiting: { reason: waitingReason, message: "back-off restarting failed container" } }
            : { running: { startedAt: "2026-12-14T10:00:00Z" } },
          lastState: waitingReason
            ? { terminated: { exitCode: 1, reason: "Error", startedAt: "", finishedAt: "2026-12-14T11:59:00Z" } }
            : {},
        },
      ],
    },
  } as ConstructorParameters<typeof Pod>[0]);

describe("podProblems", () => {
  it("names the most serious finding of a failing pod, and nothing for a healthy one", () => {
    const problems = podProblems([makePod("api", "shop", "CrashLoopBackOff"), makePod("web", "shop")], noEvents, now);

    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({
      kind: "Pod",
      name: "api",
      namespace: "shop",
      area: "workloads",
      severity: "error",
      label: "Crash loop: app",
      selfLink: "/api/v1/namespaces/shop/pods/api",
    });
  });

  it("counts a pod in kube-system among the cluster components", () => {
    const [problem] = podProblems([makePod("coredns-abc", "kube-system", "CrashLoopBackOff")], noEvents, now);

    expect(problem.area).toBe("components");
  });
});

describe("deploymentProblems", () => {
  it("reports a rollout that passed its progress deadline", () => {
    const [problem] = deploymentProblems([
      object("Deployment", "api", "shop", {
        spec: { replicas: 3 },
        status: {
          conditions: [
            {
              type: "Progressing",
              status: "False",
              reason: "ProgressDeadlineExceeded",
              message: 'ReplicaSet "api-7d4" has timed out progressing.',
            },
          ],
        },
      }),
    ]);

    expect(problem).toMatchObject({
      severity: "error",
      label: "Rollout stuck",
      summary: 'ReplicaSet "api-7d4" has timed out progressing.',
    });
  });

  it("reports a deployment without minimum availability", () => {
    const [problem] = deploymentProblems([
      object("Deployment", "api", "shop", {
        status: {
          conditions: [
            { type: "Available", status: "False", message: "Deployment does not have minimum availability." },
          ],
        },
      }),
    ]);

    expect(problem).toMatchObject({ severity: "error", label: "Unavailable" });
  });

  it("warns about unavailable replicas of an otherwise available deployment", () => {
    const [problem] = deploymentProblems([
      object("Deployment", "api", "shop", {
        spec: { replicas: 3 },
        status: { availableReplicas: 2, unavailableReplicas: 1, conditions: [{ type: "Available", status: "True" }] },
      }),
    ]);

    expect(problem).toMatchObject({
      severity: "warning",
      label: "Degraded",
      summary: "2 of 3 replicas are available.",
    });
  });

  it("leaves a healthy or scaled-down deployment alone", () => {
    expect(
      deploymentProblems([
        object("Deployment", "api", "shop", { spec: { replicas: 2 }, status: { availableReplicas: 2 } }),
        object("Deployment", "idle", "shop", { spec: { replicas: 0 }, status: {} }),
      ]),
    ).toEqual([]);
  });
});

describe("statefulSetProblems", () => {
  it("is an error with no ready replica and a warning with some", () => {
    const problems = statefulSetProblems([
      object("StatefulSet", "db", "shop", { spec: { replicas: 3 }, status: { readyReplicas: 0 } }),
      object("StatefulSet", "cache", "shop", { spec: { replicas: 3 }, status: { readyReplicas: 2 } }),
      object("StatefulSet", "queue", "shop", { spec: { replicas: 1 }, status: { readyReplicas: 1 } }),
    ]);

    expect(problems.map(({ name, severity, label }) => [name, severity, label])).toEqual([
      ["db", "error", "Unavailable"],
      ["cache", "warning", "Degraded"],
    ]);
  });
});

describe("daemonSetProblems", () => {
  it("reports nodes where the daemon is not ready, and nodes it should not run on", () => {
    const problems = daemonSetProblems([
      object("DaemonSet", "kube-proxy", "kube-system", {
        status: { desiredNumberScheduled: 3, numberReady: 2, numberMisscheduled: 1 },
      }),
    ]);

    expect(problems.map(({ label, area, summary }) => [label, area, summary])).toEqual([
      ["Degraded", "components", "Ready on 2 of the 3 nodes it should run on."],
      ["Misscheduled", "components", "Runs on 1 node(s) it should not run on."],
    ]);
  });
});

describe("jobProblems", () => {
  it("reports a failed job with its reason", () => {
    const problems = jobProblems([
      object("Job", "migrate", "shop", {
        status: {
          conditions: [
            {
              type: "Failed",
              status: "True",
              reason: "BackoffLimitExceeded",
              message: "Job has reached the specified backoff limit",
            },
          ],
        },
      }),
      object("Job", "report", "shop", { status: { conditions: [{ type: "Complete", status: "True" }] } }),
    ]);

    expect(problems).toHaveLength(1);
    expect(problems[0].summary).toBe("BackoffLimitExceeded: Job has reached the specified backoff limit");
  });
});

describe("claimProblems", () => {
  const claim = (name: string, phase: string, creationTimestamp: string) => ({
    ...object("PersistentVolumeClaim", name, "shop", { status: { phase } }),
    metadata: { name, namespace: "shop", uid: `${name}-uid`, creationTimestamp },
  });

  it("gives a pending claim a few minutes, then reports it with its latest warning", () => {
    const events: DiagnosisEventSource[] = [
      {
        type: "Warning",
        reason: "ProvisioningFailed",
        message: 'storageclass "fast" not found',
        count: 4,
        lastTimestamp: "2026-12-14T11:50:00Z",
        involvedObject: {},
      } as DiagnosisEventSource,
    ];
    const problems = claimProblems(
      [claim("data", "Pending", "2026-12-14T11:00:00Z"), claim("fresh", "Pending", "2026-12-14T11:58:00Z")],
      (target) => (target.metadata.name === "data" ? events : []),
      now,
    );

    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({ name: "data", severity: "warning", label: "Pending" });
    expect(problems[0].summary).toBe('Not bound to a volume for 60m: storageclass "fast" not found');
  });

  it("reports a lost claim as an error", () => {
    const [problem] = claimProblems([claim("data", "Lost", "2026-12-14T11:00:00Z")], noEvents, now);

    expect(problem).toMatchObject({ severity: "error", label: "Lost" });
  });
});

describe("findWorkloadProblems", () => {
  it("puts errors before warnings once sorted", () => {
    const problems = sortProblems(
      findWorkloadProblems(
        {
          pods: [makePod("api", "shop", "CrashLoopBackOff")],
          deployments: [
            object("Deployment", "web", "shop", {
              spec: { replicas: 2 },
              status: { availableReplicas: 1, unavailableReplicas: 1 },
            }),
          ],
          statefulSets: [],
          daemonSets: [],
          jobs: [],
          claims: [],
          eventsOf: noEvents,
        },
        now,
      ),
    );

    expect(problems.map(({ severity }) => severity)).toEqual(["error", "warning"]);
  });
});
