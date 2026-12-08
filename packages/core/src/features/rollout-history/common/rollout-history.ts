/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import * as yaml from "js-yaml";

import type { V1PodTemplateSpec } from "@kubernetes/client-node";

/** The workloads that keep a rollout history: Deployments in ReplicaSets, the others in ControllerRevisions. */
export const rolloutHistoryKinds = ["Deployment", "StatefulSet", "DaemonSet"] as const;
export type RolloutHistoryKind = (typeof rolloutHistoryKinds)[number];

export const isRolloutHistoryKind = (kind: string | undefined): kind is RolloutHistoryKind =>
  (rolloutHistoryKinds as readonly string[]).includes(kind ?? "");

export const revisionAnnotation = "deployment.kubernetes.io/revision";
export const changeCauseAnnotation = "kubernetes.io/change-cause";

/** Labels the controllers add to a pod template, which are not part of what was rolled out. */
const controllerLabels = ["pod-template-hash", "controller-revision-hash"];

/**
 * Annotations of a Deployment that `kubectl rollout undo` keeps rather than copying them from the
 * ReplicaSet: they describe the Deployment and its ReplicaSets, not the pod template.
 */
const deploymentOwnAnnotations = [
  "kubectl.kubernetes.io/last-applied-configuration",
  revisionAnnotation,
  "deployment.kubernetes.io/revision-history",
  "deployment.kubernetes.io/desired-replicas",
  "deployment.kubernetes.io/max-replicas",
  "deprecated.deployment.rollback.to",
];

interface ObjectMeta {
  name?: string;
  uid?: string;
  creationTimestamp?: string | Date;
  annotations?: Record<string, string>;
  labels?: Record<string, string>;
  ownerReferences?: { uid: string; controller?: boolean }[];
}

export interface ReplicaSetLike {
  metadata: ObjectMeta;
  spec?: { replicas?: number; template?: V1PodTemplateSpec };
  status?: { replicas?: number };
}

export interface ControllerRevisionLike {
  metadata: ObjectMeta;
  revision: number;
  data?: unknown;
}

export interface Revision {
  revision: number;
  /** The ReplicaSet or ControllerRevision that holds it. */
  name: string;
  createdAt: string | undefined;
  changeCause: string | undefined;
  /** The pod template, without the labels its controller adds. */
  template: V1PodTemplateSpec;
  /** The pods that the revision's ReplicaSet runs, for a Deployment. */
  replicas?: number;
  /** What a rollback to it patches the workload with. */
  source: { kind: "ReplicaSet"; annotations: Record<string, string> } | { kind: "ControllerRevision"; data: object };
}

const ownedBy = (metadata: ObjectMeta, uid: string) =>
  metadata.ownerReferences?.some((ref) => ref.uid === uid && ref.controller !== false) ?? false;

const timestamp = (value: string | Date | undefined) =>
  value instanceof Date ? value.toISOString() : (value ?? undefined);

function withoutControllerLabels(template: V1PodTemplateSpec | undefined): V1PodTemplateSpec {
  const metadata = { ...(template?.metadata ?? {}) };
  const labels = Object.fromEntries(
    Object.entries(metadata.labels ?? {}).filter(([key]) => !controllerLabels.includes(key)),
  );

  if (metadata.labels) metadata.labels = labels;

  return { ...(template ?? {}), metadata };
}

/** Drops the `$patch` directives of a ControllerRevision's data, leaving the template it holds. */
function withoutDirectives(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutDirectives);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => key !== "$patch")
        .map(([key, item]) => [key, withoutDirectives(item)]),
    );
  }

  return value;
}

const byRevision = (a: Revision, b: Revision) => b.revision - a.revision;

/** The revisions of a Deployment, newest first, from the ReplicaSets it owns. */
export function deploymentRevisions(deploymentUid: string, replicaSets: ReplicaSetLike[]): Revision[] {
  return replicaSets
    .filter(({ metadata }) => ownedBy(metadata, deploymentUid))
    .flatMap(({ metadata, spec, status }) => {
      const revision = Number(metadata.annotations?.[revisionAnnotation]);

      if (!Number.isInteger(revision) || revision <= 0) return [];

      return [
        {
          revision,
          name: metadata.name ?? "",
          createdAt: timestamp(metadata.creationTimestamp),
          changeCause: metadata.annotations?.[changeCauseAnnotation],
          template: withoutControllerLabels(spec?.template),
          replicas: status?.replicas ?? 0,
          source: { kind: "ReplicaSet" as const, annotations: metadata.annotations ?? {} },
        },
      ];
    })
    .sort(byRevision);
}

/** The revisions of a StatefulSet or DaemonSet, newest first, from the ControllerRevisions it owns. */
export function controllerRevisions(ownerUid: string, revisions: ControllerRevisionLike[]): Revision[] {
  return revisions
    .filter(({ metadata }) => ownedBy(metadata, ownerUid))
    .map(({ metadata, revision, data }) => {
      const patch = (data && typeof data === "object" ? data : {}) as object;
      const spec = (withoutDirectives(patch) as { spec?: { template?: V1PodTemplateSpec } }).spec;

      return {
        revision,
        name: metadata.name ?? "",
        createdAt: timestamp(metadata.creationTimestamp),
        changeCause: metadata.annotations?.[changeCauseAnnotation],
        template: withoutControllerLabels(spec?.template),
        source: { kind: "ControllerRevision" as const, data: patch },
      };
    })
    .sort(byRevision);
}

/** The images of a template's containers, init containers first. */
export function templateImages(template: V1PodTemplateSpec): { name: string; image: string; init: boolean }[] {
  return [
    ...(template.spec?.initContainers ?? []).map(({ name, image }) => ({ name, image: image ?? "", init: true })),
    ...(template.spec?.containers ?? []).map(({ name, image }) => ({ name, image: image ?? "", init: false })),
  ];
}

/**
 * The patch that rolls a workload back to a revision, the way `kubectl rollout undo` does. A
 * Deployment gets the ReplicaSet's template in place of its own, whole, and the ReplicaSet's
 * annotations, such as the change cause, except the ones that belong to the Deployment. The other
 * kinds get the ControllerRevision's data, a strategic merge patch that replaces the template.
 */
export function buildRollbackPatch(
  revision: Revision,
  currentAnnotations: Record<string, string> = {},
):
  | { strategy: "json"; patch: { op: "replace"; path: string; value: unknown }[] }
  | { strategy: "strategic"; patch: object } {
  if (revision.source.kind === "ControllerRevision") return { strategy: "strategic", patch: revision.source.data };

  const annotations: Record<string, string> = {};

  for (const key of deploymentOwnAnnotations) {
    if (key in currentAnnotations) annotations[key] = currentAnnotations[key];
  }

  for (const [key, value] of Object.entries(revision.source.annotations)) {
    if (!deploymentOwnAnnotations.includes(key)) annotations[key] = value;
  }

  return {
    strategy: "json",
    patch: [
      { op: "replace", path: "/spec/template", value: revision.template },
      { op: "replace", path: "/metadata/annotations", value: annotations },
    ],
  };
}

export const templateYaml = (template: V1PodTemplateSpec) => yaml.dump(template, { noRefs: true, lineWidth: -1 });

export type DiffLine = { type: "same" | "removed" | "added"; text: string };

/** A line diff from `before` to `after`, by their longest common subsequence. */
export function diffLines(before: string, after: string): DiffLine[] {
  const a = before.split("\n");
  const b = after.split("\n");

  if (a.at(-1) === "" && b.at(-1) === "") {
    a.pop();
    b.pop();
  }

  // lengths[i][j]: the longest common subsequence of a[i..] and b[j..].
  const lengths = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));

  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lengths[i][j] = a[i] === b[j] ? lengths[i + 1][j + 1] + 1 : Math.max(lengths[i + 1][j], lengths[i][j + 1]);
    }
  }

  const lines: DiffLine[] = [];
  let i = 0;
  let j = 0;

  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      lines.push({ type: "same", text: a[i] });
      i++;
      j++;
    } else if (j < b.length && (i === a.length || lengths[i][j + 1] > lengths[i + 1][j])) {
      lines.push({ type: "added", text: b[j] });
      j++;
    } else {
      lines.push({ type: "removed", text: a[i] });
      i++;
    }
  }

  return lines;
}

/** The changed lines with a few lines of context around them; `undefined` marks lines left out. */
export function diffHunks(lines: DiffLine[], context = 3): (DiffLine | undefined)[] {
  const keep = lines.map(() => false);

  lines.forEach(({ type }, index) => {
    if (type === "same") return;
    for (let k = Math.max(0, index - context); k <= Math.min(lines.length - 1, index + context); k++) keep[k] = true;
  });

  const hunks: (DiffLine | undefined)[] = [];

  lines.forEach((line, index) => {
    if (keep[index]) hunks.push(line);
    else if (hunks.length === 0 || hunks.at(-1) !== undefined) hunks.push(undefined);
  });

  return hunks;
}
