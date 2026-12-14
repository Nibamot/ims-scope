/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { formatDuration } from "@nibamot/utilities";
import { diagnosePod, findingLabels } from "../../pod-diagnosis/common/diagnose-pod";
import { areaOf } from "./problem";

import type { Pod } from "@nibamot/kube-object";

import type { DiagnosisEventSource } from "../../pod-diagnosis/common/diagnose-pod";
import type { Problem } from "./problem";

interface Condition {
  type: string;
  status: string;
  reason?: string;
  message?: string;
}

/** The fields of an object the rules read, so tests can pass plain objects. */
interface ObjectShape {
  kind: string;
  selfLink: string;
  metadata: { name: string; namespace?: string; uid?: string; creationTimestamp?: string };
}

export interface DeploymentShape extends ObjectShape {
  spec?: { replicas?: number; paused?: boolean };
  status?: { conditions?: Condition[]; availableReplicas?: number; unavailableReplicas?: number };
}

export interface StatefulSetShape extends ObjectShape {
  spec?: { replicas?: number };
  status?: { readyReplicas?: number };
}

export interface DaemonSetShape extends ObjectShape {
  status?: { desiredNumberScheduled?: number; numberReady?: number; numberMisscheduled?: number };
}

export interface JobShape extends ObjectShape {
  status?: { conditions?: Condition[] };
}

export interface ClaimShape extends ObjectShape {
  status?: { phase?: string };
}

export interface WorkloadObjects {
  pods: Pod[];
  deployments: DeploymentShape[];
  statefulSets: StatefulSetShape[];
  daemonSets: DaemonSetShape[];
  jobs: JobShape[];
  claims: ClaimShape[];
  /** The events of one object, matched by its uid. */
  eventsOf: (object: ObjectShape) => DiagnosisEventSource[];
}

/** A claim waiting this long for a volume is no longer just being provisioned. */
export const pendingClaimGraceMs = 5 * 60 * 1000;

const problemOf = (object: ObjectShape, severity: Problem["severity"], label: string, summary: string): Problem => ({
  key: `${object.kind}/${object.metadata.namespace ?? ""}/${object.metadata.name}/${label}`,
  area: areaOf(object.metadata.namespace),
  severity,
  kind: object.kind,
  name: object.metadata.name,
  namespace: object.metadata.namespace,
  label,
  summary,
  selfLink: object.selfLink,
});

const conditionText = (condition: Condition, fallback: string) => condition.message || condition.reason || fallback;

/** One problem per pod: its most serious finding, mentioning how many more it has. */
export function podProblems(pods: Pod[], eventsOf: WorkloadObjects["eventsOf"], now: Date): Problem[] {
  return pods.flatMap((pod) => {
    const [first, ...rest] = diagnosePod(pod, eventsOf(pod), { now });

    if (!first) {
      return [];
    }

    const label = first.container ? `${findingLabels[first.kind]}: ${first.container}` : findingLabels[first.kind];
    const more = rest.length > 0 ? ` (and ${rest.length} more)` : "";

    return [problemOf(pod, first.severity, label, `${first.summary}${more}`)];
  });
}

export function deploymentProblems(deployments: DeploymentShape[]): Problem[] {
  return deployments.flatMap((deployment) => {
    const conditions = deployment.status?.conditions ?? [];
    const progressing = conditions.find(({ type }) => type === "Progressing");
    const available = conditions.find(({ type }) => type === "Available");

    if (progressing?.status === "False" && progressing.reason === "ProgressDeadlineExceeded") {
      return [
        problemOf(deployment, "error", "Rollout stuck", conditionText(progressing, "The rollout made no progress.")),
      ];
    }

    if (available?.status === "False") {
      return [
        problemOf(deployment, "error", "Unavailable", conditionText(available, "Too few replicas are available.")),
      ];
    }

    const desired = deployment.spec?.replicas ?? 1;
    const unavailable = deployment.status?.unavailableReplicas ?? 0;

    if (desired > 0 && unavailable > 0) {
      const ready = deployment.status?.availableReplicas ?? 0;

      return [problemOf(deployment, "warning", "Degraded", `${ready} of ${desired} replicas are available.`)];
    }

    return [];
  });
}

export function statefulSetProblems(statefulSets: StatefulSetShape[]): Problem[] {
  return statefulSets.flatMap((statefulSet) => {
    const desired = statefulSet.spec?.replicas ?? 1;
    const ready = statefulSet.status?.readyReplicas ?? 0;

    if (desired === 0 || ready >= desired) {
      return [];
    }

    return [
      problemOf(
        statefulSet,
        ready === 0 ? "error" : "warning",
        ready === 0 ? "Unavailable" : "Degraded",
        `${ready} of ${desired} replicas are ready.`,
      ),
    ];
  });
}

export function daemonSetProblems(daemonSets: DaemonSetShape[]): Problem[] {
  return daemonSets.flatMap((daemonSet) => {
    const problems: Problem[] = [];
    const desired = daemonSet.status?.desiredNumberScheduled ?? 0;
    const ready = daemonSet.status?.numberReady ?? 0;
    const misscheduled = daemonSet.status?.numberMisscheduled ?? 0;

    if (ready < desired) {
      problems.push(
        problemOf(
          daemonSet,
          ready === 0 ? "error" : "warning",
          ready === 0 ? "Unavailable" : "Degraded",
          `Ready on ${ready} of the ${desired} nodes it should run on.`,
        ),
      );
    }

    if (misscheduled > 0) {
      problems.push(
        problemOf(daemonSet, "warning", "Misscheduled", `Runs on ${misscheduled} node(s) it should not run on.`),
      );
    }

    return problems;
  });
}

export function jobProblems(jobs: JobShape[]): Problem[] {
  return jobs.flatMap((job) => {
    const failed = job.status?.conditions?.find(({ type, status }) => type === "Failed" && status === "True");

    if (!failed) {
      return [];
    }

    const summary =
      failed.reason && failed.message
        ? `${failed.reason}: ${failed.message}`
        : conditionText(failed, "The job failed.");

    return [problemOf(job, "error", "Failed", summary)];
  });
}

export function claimProblems(claims: ClaimShape[], eventsOf: WorkloadObjects["eventsOf"], now: Date): Problem[] {
  return claims.flatMap((claim) => {
    const phase = claim.status?.phase;

    if (phase === "Lost") {
      return [problemOf(claim, "error", "Lost", "The volume bound to this claim no longer exists.")];
    }

    if (phase !== "Pending") {
      return [];
    }

    const created = Date.parse(claim.metadata.creationTimestamp ?? "");
    const waitedMs = Number.isNaN(created) ? 0 : now.getTime() - created;

    if (waitedMs < pendingClaimGraceMs) {
      return [];
    }

    const [latestWarning] = eventsOf(claim)
      .filter((event) => event.type === "Warning")
      .sort((a, b) => eventTime(b) - eventTime(a));
    const waited = `Not bound to a volume for ${formatDuration(waitedMs)}`;

    return [
      problemOf(
        claim,
        "warning",
        "Pending",
        latestWarning?.message ? `${waited}: ${latestWarning.message}` : `${waited}.`,
      ),
    ];
  });
}

const eventTime = (event: DiagnosisEventSource) =>
  Date.parse(event.lastTimestamp || event.eventTime || event.firstTimestamp || "") || 0;

export function findWorkloadProblems(objects: WorkloadObjects, now = new Date()): Problem[] {
  return [
    ...podProblems(objects.pods, objects.eventsOf, now),
    ...deploymentProblems(objects.deployments),
    ...statefulSetProblems(objects.statefulSets),
    ...daemonSetProblems(objects.daemonSets),
    ...jobProblems(objects.jobs),
    ...claimProblems(objects.claims, objects.eventsOf, now),
  ];
}
