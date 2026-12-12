/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import type { KubeEvent, Pod, PodContainerStatus } from "@nibamot/kube-object";

export type FindingKind =
  | "evicted"
  | "unschedulable"
  | "mount-failure"
  | "image-pull"
  | "config-error"
  | "oom-killed"
  | "crash-loop"
  | "exited"
  | "probe-failure"
  | "recent-restarts"
  | "stuck-terminating"
  | "not-ready"
  | "failed";

export type FindingSeverity = "error" | "warning";

/** A few words for each kind of finding, short enough for a table cell. */
export const findingLabels: Record<FindingKind, string> = {
  evicted: "Evicted",
  unschedulable: "Unschedulable",
  "mount-failure": "Mount failure",
  "image-pull": "Image pull",
  "config-error": "Cannot start",
  "oom-killed": "Out of memory",
  "crash-loop": "Crash loop",
  exited: "Exited",
  "probe-failure": "Probe failing",
  "recent-restarts": "Restarted",
  "stuck-terminating": "Stuck terminating",
  "not-ready": "Not ready",
  failed: "Failed",
};

export interface DiagnosisEvent {
  reason: string;
  message: string;
  count: number;
  lastSeen?: string;
}

export interface Finding {
  kind: FindingKind;
  severity: FindingSeverity;
  /** The container the finding is about, when it is about one. */
  container?: string;
  initContainer?: boolean;
  summary: string;
  details: string[];
  events: DiagnosisEvent[];
  /**
   * Which instance of the container wrote the logs of the failure: the previous one, or the
   * current one while it sits terminated between restarts.
   */
  crashLogs?: "previous" | "current";
}

/** The fields of a KubeEvent the rules read, so tests can pass plain objects. */
export type DiagnosisEventSource = Pick<
  KubeEvent,
  "type" | "reason" | "message" | "count" | "series" | "lastTimestamp" | "eventTime" | "firstTimestamp"
> & {
  involvedObject: { fieldPath?: string };
};

export interface DiagnosePodOptions {
  now?: Date;
  /** A restart counts as recent when the previous instance finished within this window. */
  recentRestartWindowMs?: number;
}

const imagePullReasons = new Set(["ImagePullBackOff", "ErrImagePull", "InvalidImageName", "ErrImageNeverPull"]);
const configErrorReasons = new Set(["CreateContainerConfigError", "CreateContainerError", "RunContainerError"]);
const mountFailureReasons = new Set(["FailedMount", "FailedAttachVolume", "FailedMapVolume"]);
const imagePullEventReasons = new Set(["Failed", "ErrImagePull", "BackOff", "InspectFailed", "ErrImageNeverPull"]);

const defaultRecentRestartWindowMs = 60 * 60 * 1000;
const terminatingGraceMarginMs = 60 * 1000;

/**
 * Works out why a pod is unhealthy from its status and its Warning events.
 * Returns the findings most severe first, or nothing for a healthy pod.
 * It only matches Kubernetes reason codes; any text shown comes from the cluster.
 */
export function diagnosePod(
  pod: Pod,
  events: DiagnosisEventSource[],
  { now = new Date(), recentRestartWindowMs = defaultRecentRestartWindowMs }: DiagnosePodOptions = {},
): Finding[] {
  const warnings = events.filter((event) => event.type === "Warning");
  const findings: Finding[] = [];
  const status = pod.status;

  if (status?.reason === "Evicted") {
    findings.push({
      kind: "evicted",
      severity: "error",
      summary: status.message ? `Evicted: ${status.message}` : "The pod was evicted from its node.",
      details: [],
      events: summariseEvents(warnings.filter((event) => event.reason === "Evicted")),
    });

    return findings;
  }

  const stuck = diagnoseStuckTerminating(pod, now);

  if (stuck) {
    findings.push(stuck);
  }

  const scheduled = pod.getConditions().find(({ type }) => type === "PodScheduled");

  if (scheduled?.status === "False") {
    const schedulingEvents = summariseEvents(warnings.filter((event) => event.reason === "FailedScheduling"));

    findings.push({
      kind: "unschedulable",
      severity: "error",
      summary: `Cannot be scheduled: ${schedulingEvents[0]?.message || scheduled.message || scheduled.reason || "no node fits"}`,
      details: [],
      events: schedulingEvents,
    });
  }

  const mountEvents = summariseEvents(warnings.filter((event) => mountFailureReasons.has(event.reason ?? "")));

  if (mountEvents.length > 0) {
    findings.push({
      kind: "mount-failure",
      severity: "error",
      summary: `A volume cannot be mounted: ${mountEvents[0].message}`,
      details: [],
      events: mountEvents,
    });
  }

  const containers = [
    ...(status?.initContainerStatuses ?? []).map((containerStatus) => ({ containerStatus, init: true })),
    ...(status?.containerStatuses ?? []).map((containerStatus) => ({ containerStatus, init: false })),
  ];

  for (const { containerStatus, init } of containers) {
    const containerEvents = warnings.filter((event) => eventContainer(event) === containerStatus.name);

    findings.push(
      ...diagnoseContainer(pod, containerStatus, init, containerEvents, now.getTime() - recentRestartWindowMs),
    );
  }

  if (findings.length === 0) {
    const fallback = diagnoseFallback(pod, warnings);

    if (fallback) {
      findings.push(fallback);
    }
  }

  // Stable sort: errors first, rule order otherwise
  return findings.sort((a, b) => severityRank(a.severity) - severityRank(b.severity));
}

function diagnoseContainer(
  pod: Pod,
  containerStatus: PodContainerStatus,
  init: boolean,
  events: DiagnosisEventSource[],
  recentSince: number,
): Finding[] {
  const { name, state, lastState, restartCount } = containerStatus;
  const label = `${init ? "Init container" : "Container"} "${name}"`;
  const base = { container: name, initContainer: init || undefined };
  const findings: Finding[] = [];
  const waitingReason = state?.waiting?.reason ?? "";
  const probeEvents = summariseEvents(events.filter((event) => event.reason === "Unhealthy"));
  const livenessFailing = probeEvents.some(({ message }) => /^(liveness|startup) probe/i.test(message));

  if (imagePullReasons.has(waitingReason)) {
    // "Error: ImagePullBackOff" and the like only repeat the waiting reason
    const pullEvents = summariseEvents(
      events.filter(
        (event) => imagePullEventReasons.has(event.reason ?? "") && !/^Error: \w+$/.test(event.message?.trim() ?? ""),
      ),
    );
    const pullError = pullEvents.find(({ message }) => /^Failed to pull image/i.test(message))?.message;
    const hint = imagePullHint(pullError ?? state?.waiting?.message ?? "");

    findings.push({
      ...base,
      kind: "image-pull",
      severity: "error",
      summary: `${label} cannot pull its image "${imageOf(pod, name, init) ?? containerStatus.image}" (${waitingReason}).`,
      // The pull error is already in the events when there is one
      details: [...(hint ? [hint] : []), ...(!pullError && state?.waiting?.message ? [state.waiting.message] : [])],
      events: pullEvents,
    });

    return findings;
  }

  if (configErrorReasons.has(waitingReason)) {
    findings.push({
      ...base,
      kind: "config-error",
      severity: "error",
      summary: `${label} cannot be created (${waitingReason})${state?.waiting?.message ? `: ${state.waiting.message}` : "."}`,
      details: [],
      events: summariseEvents(events.filter((event) => event.reason === "Failed")),
    });

    return findings;
  }

  const lastTerminated = lastState?.terminated;
  const currentTerminated = state?.terminated;

  if (lastTerminated?.reason === "OOMKilled" || currentTerminated?.reason === "OOMKilled") {
    const limit = memoryLimitOf(pod, name, init);

    findings.push({
      ...base,
      kind: "oom-killed",
      severity: "error",
      summary: `${label} was killed for running out of memory (OOMKilled).`,
      details: [
        limit ? `Its memory limit is ${limit}.` : "It has no memory limit, so the node ran out of memory.",
        ...restartDetails(restartCount, lastTerminated?.finishedAt ?? currentTerminated?.finishedAt),
      ],
      events: [],
      crashLogs: currentTerminated?.reason === "OOMKilled" ? "current" : lastTerminated ? "previous" : undefined,
    });

    return findings;
  }

  const probeHint = (exitCode: number) =>
    livenessFailing && isKillExit(exitCode) ? ["The failing liveness or startup probe may be what restarts it."] : [];
  const willRestart = pod.spec?.restartPolicy !== "Never";
  // Between restarts the container sits in "terminated" rather than "waiting: CrashLoopBackOff"
  const crash =
    waitingReason === "CrashLoopBackOff" && lastTerminated
      ? lastTerminated
      : currentTerminated && currentTerminated.exitCode !== 0 && willRestart && restartCount > 0
        ? currentTerminated
        : undefined;

  if (crash) {
    findings.push({
      ...base,
      kind: "crash-loop",
      severity: "error",
      summary: `${label} keeps crashing: ${describeExit(crash.exitCode, crash.reason, crash.signal)}.`,
      details: [
        ...restartDetails(restartCount, crash.finishedAt),
        ...(crash.message ? [crash.message] : []),
        ...probeHint(crash.exitCode),
      ],
      events: summariseEvents(events.filter((event) => event.reason === "BackOff")),
      crashLogs: crash === currentTerminated ? "current" : "previous",
    });
  } else if (currentTerminated && currentTerminated.exitCode !== 0) {
    findings.push({
      ...base,
      kind: "exited",
      severity: "error",
      summary: `${label} exited: ${describeExit(currentTerminated.exitCode, currentTerminated.reason, currentTerminated.signal)}.`,
      details: currentTerminated.message ? [currentTerminated.message] : [],
      events: [],
    });
  } else if (
    restartCount > 0 &&
    lastTerminated &&
    lastTerminated.exitCode !== 0 &&
    Date.parse(lastTerminated.finishedAt) >= recentSince
  ) {
    findings.push({
      ...base,
      kind: "recent-restarts",
      severity: "warning",
      summary: `${label} restarted recently; its last run ended with ${describeExit(lastTerminated.exitCode, lastTerminated.reason, lastTerminated.signal)}.`,
      details: [...restartDetails(restartCount, lastTerminated.finishedAt), ...probeHint(lastTerminated.exitCode)],
      events: [],
      crashLogs: "previous",
    });
  }

  if (probeEvents.length > 0) {
    findings.push({
      ...base,
      kind: "probe-failure",
      severity: livenessFailing ? "error" : "warning",
      // An exec probe with no output leaves "Liveness probe failed:" with nothing after it
      summary: `${label} is failing its health checks: ${probeEvents[0].message.replace(/:\s*$/, "")}.`,
      details: [],
      events: probeEvents,
    });
  } else if (!init && state?.running && !containerStatus.ready && !findings.length) {
    findings.push({
      ...base,
      kind: "not-ready",
      severity: "warning",
      summary: `${label} is running but not ready.`,
      details: [],
      events: [],
    });
  }

  return findings;
}

function diagnoseStuckTerminating(pod: Pod, now: Date): Finding | undefined {
  const deletedAt = pod.metadata.deletionTimestamp;

  if (!deletedAt) {
    return undefined;
  }

  const graceMs = (pod.metadata.deletionGracePeriodSeconds ?? pod.spec?.terminationGracePeriodSeconds ?? 30) * 1000;

  // deletionTimestamp is already "deleted at + grace period", so only the margin is added
  if (now.getTime() - Date.parse(deletedAt) < terminatingGraceMarginMs) {
    return undefined;
  }

  const finalizers = pod.metadata.finalizers ?? [];

  return {
    kind: "stuck-terminating",
    severity: "warning",
    summary: "The pod is stuck terminating.",
    details: [
      ...(finalizers.length ? [`Finalizers still set: ${finalizers.join(", ")}.`] : []),
      `It should have been gone after its ${graceMs / 1000}s grace period. If its node is unreachable, the kubelet cannot confirm the deletion.`,
    ],
    events: [],
  };
}

function diagnoseFallback(pod: Pod, warnings: DiagnosisEventSource[]): Finding | undefined {
  const status = pod.status;
  const phase = status?.phase;

  if (phase === "Failed") {
    return {
      kind: "failed",
      severity: "error",
      summary: `The pod failed${status?.reason ? ` (${status.reason})` : ""}${status?.message ? `: ${status.message}` : "."}`,
      details: [],
      events: summariseEvents(warnings),
    };
  }

  const ready = pod.getConditions().find(({ type }) => type === "Ready");

  if (phase === "Running" && ready?.status === "False") {
    return {
      kind: "not-ready",
      severity: "warning",
      summary: `The pod is running but not ready${ready.message ? `: ${ready.message}` : "."}`,
      details: [],
      events: summariseEvents(warnings),
    };
  }

  return undefined;
}

/** Groups events with the same reason and message, keeping the total count and the latest time. */
export function summariseEvents(events: DiagnosisEventSource[]): DiagnosisEvent[] {
  const grouped = new Map<string, DiagnosisEvent>();

  for (const event of events) {
    const reason = event.reason ?? "";
    const message = (event.message ?? "").trim();
    const key = `${reason}\u0000${message}`;
    const count = event.count ?? event.series?.count ?? 1;
    const lastSeen = event.lastTimestamp || event.series?.lastObservedTime || event.eventTime || event.firstTimestamp;
    const existing = grouped.get(key);

    if (existing) {
      existing.count += count;

      if (lastSeen && (!existing.lastSeen || Date.parse(lastSeen) > Date.parse(existing.lastSeen))) {
        existing.lastSeen = lastSeen;
      }
    } else {
      grouped.set(key, { reason, message, count, lastSeen });
    }
  }

  return [...grouped.values()].sort((a, b) => Date.parse(b.lastSeen ?? "0") - Date.parse(a.lastSeen ?? "0"));
}

/** Reads the container name from a field path such as `spec.containers{api}`. */
export function eventContainer(event: DiagnosisEventSource): string | undefined {
  return /^spec\.(?:init|ephemeral)?[cC]ontainers\{([^}]+)\}/.exec(event.involvedObject.fieldPath ?? "")?.[1];
}

export function describeExit(exitCode: number, reason?: string, signal?: number): string {
  const meaning = exitCodeMeaning(exitCode, signal);

  return `exit code ${exitCode}${reason ? ` (${reason})` : ""}${meaning ? `, ${meaning}` : ""}`;
}

function exitCodeMeaning(exitCode: number, signal?: number): string | undefined {
  switch (exitCode) {
    case 126:
      return "the command is not executable";
    case 127:
      return "the command was not found in the image";
    case 137:
      return "killed with SIGKILL";
    case 139:
      return "segmentation fault";
    case 143:
      return "stopped with SIGTERM";
    default:
      return signal ? `signal ${signal}` : undefined;
  }
}

function isKillExit(exitCode: number) {
  return exitCode === 137 || exitCode === 143;
}

function imagePullHint(message: string): string | undefined {
  if (/unauthorized|authentication required|pull access denied|denied|403 forbidden/i.test(message)) {
    return "The registry refused access: check the image name and the pod's imagePullSecrets.";
  }

  if (/no such host|failed to do request|dial tcp|i\/o timeout|bad gateway|connection refused/i.test(message)) {
    return "The registry could not be reached: check the registry name and the node's network access to it.";
  }

  if (/not found|manifest unknown/i.test(message)) {
    return "The image or tag does not exist.";
  }

  if (/toomanyrequests|rate limit/i.test(message)) {
    return "The registry is rate limiting pulls.";
  }

  return undefined;
}

function restartDetails(restartCount: number, finishedAt?: string): string[] {
  if (restartCount === 0) {
    return [];
  }

  return [
    `Restarted ${restartCount} ${restartCount === 1 ? "time" : "times"}${finishedAt ? `, last exit at ${finishedAt}` : ""}.`,
  ];
}

function containerSpec(pod: Pod, name: string, init: boolean) {
  return (init ? pod.getInitContainers() : pod.getContainers()).find((container) => container.name === name);
}

function imageOf(pod: Pod, name: string, init: boolean) {
  return containerSpec(pod, name, init)?.image;
}

function memoryLimitOf(pod: Pod, name: string, init: boolean) {
  return containerSpec(pod, name, init)?.resources?.limits?.memory;
}

function severityRank(severity: FindingSeverity) {
  return severity === "error" ? 0 : 1;
}
