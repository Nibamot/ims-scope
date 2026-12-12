/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { Pod } from "@nibamot/kube-object";
import { describeExit, diagnosePod, eventContainer, summariseEvents } from "./diagnose-pod";

import type { PodContainerStatus } from "@nibamot/kube-object";

import type { DiagnosisEventSource } from "./diagnose-pod";

const now = new Date("2026-12-11T12:00:00Z");

interface PodShape {
  phase?: string;
  reason?: string;
  message?: string;
  conditions?: { type: string; status: string; reason?: string; message?: string }[];
  containerStatuses?: Partial<PodContainerStatus>[];
  initContainerStatuses?: Partial<PodContainerStatus>[];
  containers?: { name: string; image?: string; resources?: { limits?: Record<string, string> } }[];
  initContainers?: { name: string; image?: string }[];
  deletionTimestamp?: string;
  finalizers?: string[];
  restartPolicy?: string;
}

const containerStatus = (overrides: Partial<PodContainerStatus>): PodContainerStatus => ({
  name: "api",
  ready: true,
  restartCount: 0,
  image: "registry.example.com/api:1.0",
  imageID: "",
  state: { running: { startedAt: "2026-12-11T10:00:00Z" } },
  ...overrides,
});

const makePod = (shape: PodShape = {}) =>
  new Pod({
    apiVersion: "v1",
    kind: "Pod",
    metadata: {
      name: "api-0",
      namespace: "shop",
      uid: "pod-uid",
      resourceVersion: "1",
      selfLink: "/api/v1/namespaces/shop/pods/api-0",
      deletionTimestamp: shape.deletionTimestamp,
      finalizers: shape.finalizers,
    },
    spec: {
      containers: shape.containers ?? [{ name: "api", image: "registry.example.com/api:1.0" }],
      initContainers: shape.initContainers ?? [],
      restartPolicy: shape.restartPolicy,
    },
    status: {
      phase: shape.phase ?? "Running",
      reason: shape.reason,
      message: shape.message,
      conditions: (
        shape.conditions ?? [
          { type: "PodScheduled", status: "True" },
          { type: "Ready", status: "True" },
        ]
      ).map((condition) => ({ lastProbeTime: 0, lastTransitionTime: "", ...condition })),
      containerStatuses: (shape.containerStatuses ?? [{}]).map(containerStatus),
      initContainerStatuses: (shape.initContainerStatuses ?? []).map(containerStatus),
    },
  } as ConstructorParameters<typeof Pod>[0]);

const warning = (reason: string, message: string, rest: Partial<DiagnosisEventSource> = {}): DiagnosisEventSource => ({
  type: "Warning",
  reason,
  message,
  count: 1,
  lastTimestamp: "2026-12-11T11:58:00Z",
  involvedObject: { fieldPath: "" },
  ...rest,
});

const onContainer = (name: string) => ({ involvedObject: { fieldPath: `spec.containers{${name}}` } });

describe("diagnosePod", () => {
  it("finds nothing for a healthy pod", () => {
    expect(diagnosePod(makePod(), [], { now })).toEqual([]);
  });

  it("ignores Normal events and an old restart", () => {
    const pod = makePod({
      containerStatuses: [
        {
          restartCount: 2,
          lastState: {
            terminated: { exitCode: 1, reason: "Error", startedAt: "", finishedAt: "2026-12-10T08:00:00Z" },
          },
        },
      ],
    });

    expect(diagnosePod(pod, [{ ...warning("Pulled", "pulled"), type: "Normal" }], { now })).toEqual([]);
  });

  it("explains a crash loop with the exit code, restarts and previous logs", () => {
    const pod = makePod({
      phase: "Running",
      conditions: [
        { type: "PodScheduled", status: "True" },
        { type: "Ready", status: "False" },
      ],
      containerStatuses: [
        {
          ready: false,
          restartCount: 14,
          state: { waiting: { reason: "CrashLoopBackOff", message: "back-off 5m0s" } },
          lastState: {
            terminated: { exitCode: 1, reason: "Error", startedAt: "", finishedAt: "2026-12-11T11:55:00Z" },
          },
        },
      ],
    });
    const events = [
      warning("BackOff", "Back-off restarting failed container api", { count: 41, ...onContainer("api") }),
    ];

    const [finding, ...rest] = diagnosePod(pod, events, { now });

    expect(rest).toEqual([]);
    expect(finding).toMatchObject({
      kind: "crash-loop",
      severity: "error",
      container: "api",
      crashLogs: "previous",
      summary: 'Container "api" keeps crashing: exit code 1 (Error).',
      details: ["Restarted 14 times, last exit at 2026-12-11T11:55:00Z."],
      events: [{ reason: "BackOff", count: 41 }],
    });
  });

  it("links a crash loop to a failing liveness probe when the container was killed", () => {
    const pod = makePod({
      containerStatuses: [
        {
          ready: false,
          restartCount: 3,
          state: { waiting: { reason: "CrashLoopBackOff", message: "" } },
          lastState: {
            terminated: { exitCode: 137, reason: "Error", startedAt: "", finishedAt: "2026-12-11T11:59:00Z" },
          },
        },
      ],
    });
    const events = [
      warning("Unhealthy", "Liveness probe failed: HTTP probe failed with statuscode: 500", onContainer("api")),
    ];

    const findings = diagnosePod(pod, events, { now });

    expect(findings.map(({ kind }) => kind)).toEqual(["crash-loop", "probe-failure"]);
    expect(findings[0].summary).toContain("killed with SIGKILL");
    expect(findings[0].details).toContain("The failing liveness or startup probe may be what restarts it.");
    expect(findings[1]).toMatchObject({ severity: "error", summary: expect.stringContaining("Liveness probe failed") });
  });

  it("reports OOMKilled with the memory limit", () => {
    const pod = makePod({
      containers: [{ name: "api", resources: { limits: { memory: "256Mi" } } }],
      containerStatuses: [
        {
          restartCount: 5,
          state: { waiting: { reason: "CrashLoopBackOff", message: "" } },
          lastState: {
            terminated: { exitCode: 137, reason: "OOMKilled", startedAt: "", finishedAt: "2026-12-11T11:59:00Z" },
          },
        },
      ],
    });

    expect(diagnosePod(pod, [], { now })).toMatchObject([
      {
        kind: "oom-killed",
        crashLogs: "previous",
        details: ["Its memory limit is 256Mi.", "Restarted 5 times, last exit at 2026-12-11T11:59:00Z."],
      },
    ]);
  });

  it.each([
    [
      "pull access denied for api, repository does not exist or may require 'docker login'",
      "The registry refused access",
    ],
    ['failed to resolve reference "registry.example.com/api:9.9": not found', "does not exist"],
    ["429 Too Many Requests - Server message: toomanyrequests", "rate limiting"],
  ])("explains an image pull failure: %s", (message, hint) => {
    const pod = makePod({
      phase: "Pending",
      containerStatuses: [
        { ready: false, state: { waiting: { reason: "ImagePullBackOff", message: "Back-off pulling image" } } },
      ],
    });
    const events = [
      warning("Failed", `Failed to pull image "registry.example.com/api:1.0": ${message}`, onContainer("api")),
    ];

    const [finding] = diagnosePod(pod, events, { now });

    expect(finding).toMatchObject({
      kind: "image-pull",
      summary: 'Container "api" cannot pull its image "registry.example.com/api:1.0" (ImagePullBackOff).',
    });
    expect(finding.details[0]).toContain(hint);
  });

  it("explains a missing ConfigMap", () => {
    const pod = makePod({
      phase: "Pending",
      containerStatuses: [
        {
          ready: false,
          state: { waiting: { reason: "CreateContainerConfigError", message: 'configmap "api-config" not found' } },
        },
      ],
    });

    expect(diagnosePod(pod, [], { now })).toMatchObject([
      {
        kind: "config-error",
        summary: 'Container "api" cannot be created (CreateContainerConfigError): configmap "api-config" not found',
      },
    ]);
  });

  it("explains why the pod cannot be scheduled, preferring the scheduler's event", () => {
    const pod = makePod({
      phase: "Pending",
      conditions: [{ type: "PodScheduled", status: "False", reason: "Unschedulable", message: "old message" }],
      containerStatuses: [],
    });
    const events = [
      warning("FailedScheduling", "0/3 nodes are available: 3 Insufficient memory.", {
        lastTimestamp: "2026-12-11T11:59:00Z",
      }),
      warning("FailedScheduling", "0/3 nodes are available: 3 node(s) didn't match node selector.", {
        lastTimestamp: "2026-12-11T11:00:00Z",
      }),
    ];

    expect(diagnosePod(pod, events, { now })).toMatchObject([
      { kind: "unschedulable", summary: "Cannot be scheduled: 0/3 nodes are available: 3 Insufficient memory." },
    ]);
  });

  it("falls back to the PodScheduled condition when there is no event", () => {
    const pod = makePod({
      phase: "Pending",
      conditions: [{ type: "PodScheduled", status: "False", reason: "Unschedulable", message: "no nodes" }],
      containerStatuses: [],
    });

    expect(diagnosePod(pod, [], { now })[0].summary).toBe("Cannot be scheduled: no nodes");
  });

  it("reports volume mount failures", () => {
    const pod = makePod({
      phase: "Pending",
      containerStatuses: [{ ready: false, state: { waiting: { reason: "ContainerCreating", message: "" } } }],
    });
    const events = [
      warning("FailedMount", 'MountVolume.SetUp failed for volume "data": secret "db" not found', { count: 7 }),
    ];

    expect(diagnosePod(pod, events, { now })).toMatchObject([
      { kind: "mount-failure", summary: expect.stringContaining('secret "db" not found'), events: [{ count: 7 }] },
    ]);
  });

  it("reports a failing init container", () => {
    const pod = makePod({
      phase: "Pending",
      initContainers: [{ name: "migrate", image: "registry.example.com/migrate:1.0" }],
      initContainerStatuses: [
        {
          name: "migrate",
          ready: false,
          restartCount: 2,
          state: { waiting: { reason: "CrashLoopBackOff", message: "" } },
          lastState: {
            terminated: { exitCode: 127, reason: "Error", startedAt: "", finishedAt: "2026-12-11T11:59:00Z" },
          },
        },
      ],
      containerStatuses: [{ ready: false, state: { waiting: { reason: "PodInitializing", message: "" } } }],
    });

    expect(diagnosePod(pod, [], { now })).toMatchObject([
      {
        kind: "crash-loop",
        container: "migrate",
        initContainer: true,
        summary: expect.stringMatching(/^Init container "migrate" keeps crashing: .*command was not found/),
      },
    ]);
  });

  it("reports a container that exited and will not restart", () => {
    const pod = makePod({
      phase: "Failed",
      containerStatuses: [
        {
          ready: false,
          state: { terminated: { exitCode: 2, reason: "Error", startedAt: "", finishedAt: "2026-12-11T11:00:00Z" } },
        },
      ],
    });

    expect(diagnosePod(pod, [], { now })).toMatchObject([
      { kind: "exited", summary: 'Container "api" exited: exit code 2 (Error).' },
    ]);
  });

  it("reports a recent restart of a container that is running again", () => {
    const pod = makePod({
      containerStatuses: [
        {
          restartCount: 1,
          lastState: {
            terminated: { exitCode: 143, reason: "Error", startedAt: "", finishedAt: "2026-12-11T11:30:00Z" },
          },
        },
      ],
    });

    expect(diagnosePod(pod, [], { now })).toMatchObject([
      { kind: "recent-restarts", severity: "warning", crashLogs: "previous" },
    ]);
  });

  it("reports a failing readiness probe as a warning", () => {
    const pod = makePod({
      conditions: [
        { type: "PodScheduled", status: "True" },
        { type: "Ready", status: "False" },
      ],
      containerStatuses: [{ ready: false }],
    });
    const events = [warning("Unhealthy", "Readiness probe failed: connection refused", onContainer("api"))];

    expect(diagnosePod(pod, events, { now })).toMatchObject([{ kind: "probe-failure", severity: "warning" }]);
  });

  it("reports a running container that is not ready without probe events", () => {
    const pod = makePod({
      conditions: [
        { type: "PodScheduled", status: "True" },
        { type: "Ready", status: "False" },
      ],
      containerStatuses: [{ ready: false }],
    });

    expect(diagnosePod(pod, [], { now })).toMatchObject([{ kind: "not-ready", container: "api" }]);
  });

  it("reports an evicted pod and nothing else", () => {
    const pod = makePod({
      phase: "Failed",
      reason: "Evicted",
      message: "The node was low on resource: memory.",
      containerStatuses: [
        { ready: false, state: { terminated: { exitCode: 137, reason: "", startedAt: "", finishedAt: "" } } },
      ],
    });

    expect(diagnosePod(pod, [], { now })).toMatchObject([
      { kind: "evicted", summary: "Evicted: The node was low on resource: memory." },
    ]);
  });

  it("reports a pod stuck terminating, but not one that is still within its grace period", () => {
    const stuck = makePod({ deletionTimestamp: "2026-12-11T11:00:00Z", finalizers: ["example.com/cleanup"] });
    const leaving = makePod({ deletionTimestamp: "2026-12-11T11:59:30Z" });

    expect(diagnosePod(stuck, [], { now })).toMatchObject([
      { kind: "stuck-terminating", details: [expect.stringContaining("example.com/cleanup"), expect.any(String)] },
    ]);
    expect(diagnosePod(leaving, [], { now })).toEqual([]);
  });

  it("falls back to the pod's own reason when it failed for another reason", () => {
    const pod = makePod({
      phase: "Failed",
      reason: "DeadlineExceeded",
      message: "Pod was active too long",
      containerStatuses: [],
    });

    expect(diagnosePod(pod, [], { now })).toMatchObject([
      { kind: "failed", summary: "The pod failed (DeadlineExceeded): Pod was active too long" },
    ]);
  });

  it("puts errors before warnings", () => {
    const pod = makePod({
      phase: "Pending",
      containers: [{ name: "api" }, { name: "sidecar" }],
      containerStatuses: [
        { name: "sidecar", ready: false },
        { name: "api", ready: false, state: { waiting: { reason: "ErrImagePull", message: "" } } },
      ],
    });
    const events = [warning("Unhealthy", "Readiness probe failed: 503", onContainer("sidecar"))];

    expect(diagnosePod(pod, events, { now }).map(({ kind }) => kind)).toEqual(["image-pull", "probe-failure"]);
  });

  it("only attaches a container's events to that container", () => {
    const pod = makePod({
      containers: [{ name: "api" }, { name: "sidecar" }],
      containerStatuses: [{ name: "api" }, { name: "sidecar" }],
    });
    const events = [warning("Unhealthy", "Liveness probe failed: timeout", onContainer("sidecar"))];

    expect(diagnosePod(pod, events, { now })).toMatchObject([{ kind: "probe-failure", container: "sidecar" }]);
  });

  // The shapes below were taken from pods broken on purpose in a real cluster

  it("treats a container between restarts as crash looping, not as exited", () => {
    const pod = makePod({
      containerStatuses: [
        {
          ready: false,
          restartCount: 2,
          state: { terminated: { exitCode: 1, reason: "Error", startedAt: "", finishedAt: "2026-12-11T11:59:50Z" } },
          lastState: {
            terminated: { exitCode: 1, reason: "Error", startedAt: "", finishedAt: "2026-12-11T11:59:30Z" },
          },
        },
      ],
    });

    expect(diagnosePod(pod, [], { now })).toMatchObject([
      {
        kind: "crash-loop",
        crashLogs: "current",
        details: ["Restarted 2 times, last exit at 2026-12-11T11:59:50Z."],
      },
    ]);
  });

  it("reports a container that will not be restarted as exited", () => {
    const pod = makePod({
      phase: "Failed",
      restartPolicy: "Never",
      containerStatuses: [
        {
          ready: false,
          restartCount: 1,
          state: { terminated: { exitCode: 3, reason: "Error", startedAt: "", finishedAt: "2026-12-11T11:00:00Z" } },
        },
      ],
    });

    expect(diagnosePod(pod, [], { now })).toMatchObject([{ kind: "exited" }]);
  });

  it("shows the real pull error rather than the events that repeat the waiting reason", () => {
    const pod = makePod({
      phase: "Pending",
      containerStatuses: [
        { ready: false, state: { waiting: { reason: "ErrImagePull", message: "Error: ImagePullBackOff" } } },
      ],
    });
    const pullError =
      'Failed to pull image "registry.invalid.example/nope:9.9": failed to resolve reference: failed to do request: Head "https://registry.invalid.example/v2/nope/manifests/9.9": Bad Gateway';
    const events = [
      warning("Failed", "Error: ImagePullBackOff", onContainer("api")),
      warning("Failed", pullError, onContainer("api")),
      warning("Failed", "Error: ErrImagePull", onContainer("api")),
    ];

    expect(diagnosePod(pod, events, { now })).toMatchObject([
      {
        kind: "image-pull",
        details: ["The registry could not be reached: check the registry name and the node's network access to it."],
        events: [{ message: pullError }],
      },
    ]);
  });

  it("does not leave a dangling colon when a probe failed without output", () => {
    const pod = makePod({
      containerStatuses: [
        {
          restartCount: 1,
          lastState: {
            terminated: { exitCode: 137, reason: "Error", startedAt: "", finishedAt: "2026-12-11T11:59:00Z" },
          },
        },
      ],
    });
    const events = [warning("Unhealthy", "Liveness probe failed: ", { count: 2, ...onContainer("api") })];

    const findings = diagnosePod(pod, events, { now });

    expect(findings.map(({ kind }) => kind)).toEqual(["probe-failure", "recent-restarts"]);
    expect(findings[0].summary).toBe('Container "api" is failing its health checks: Liveness probe failed.');
    expect(findings[1].details).toContain("The failing liveness or startup probe may be what restarts it.");
  });
});

describe("summariseEvents", () => {
  it("merges identical events, adds their counts and keeps the latest time, newest first", () => {
    expect(
      summariseEvents([
        warning("BackOff", "restarting", { count: 2, lastTimestamp: "2026-12-11T10:00:00Z" }),
        warning("Failed", "pull", {
          count: undefined,
          lastTimestamp: undefined,
          series: { count: 4, lastObservedTime: "2026-12-11T09:00:00Z" },
        }),
        warning("BackOff", "restarting", { count: 3, lastTimestamp: "2026-12-11T11:00:00Z" }),
      ]),
    ).toEqual([
      { reason: "BackOff", message: "restarting", count: 5, lastSeen: "2026-12-11T11:00:00Z" },
      { reason: "Failed", message: "pull", count: 4, lastSeen: "2026-12-11T09:00:00Z" },
    ]);
  });
});

describe("eventContainer", () => {
  it.each([
    ["spec.containers{api}", "api"],
    ["spec.initContainers{migrate}", "migrate"],
    ["spec.ephemeralContainers{debugger-x1}", "debugger-x1"],
    ["", undefined],
    ["spec.volumes{data}", undefined],
  ])("reads %j", (fieldPath, expected) => {
    expect(eventContainer(warning("X", "", { involvedObject: { fieldPath } }))).toBe(expected);
  });
});

describe("describeExit", () => {
  it("adds the meaning of well-known exit codes", () => {
    expect(describeExit(1, "Error")).toBe("exit code 1 (Error)");
    expect(describeExit(127)).toBe("exit code 127, the command was not found in the image");
    expect(describeExit(42, undefined, 6)).toBe("exit code 42, signal 6");
  });
});
