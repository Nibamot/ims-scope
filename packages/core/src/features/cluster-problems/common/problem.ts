/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

/** Where a problem belongs: the parts that run the cluster, what runs on it, or the certificates it serves. */
export type ProblemArea = "components" | "workloads" | "certificates";

export type ProblemSeverity = "error" | "warning";

export interface Problem {
  /** Unique among the problems of one cluster. */
  key: string;
  area: ProblemArea;
  severity: ProblemSeverity;
  /** The kind of the object, or what the problem is about when it is not an object ("API server"). */
  kind: string;
  name: string;
  namespace?: string;
  /** A few words, short enough for a table cell. */
  label: string;
  summary: string;
  /** Opens the object's details, when the problem is about an object. */
  selfLink?: string;
}

/** Errors first, then by kind, namespace and name. */
export function sortProblems(problems: Problem[]): Problem[] {
  return [...problems].sort(
    (a, b) =>
      severityRank(a.severity) - severityRank(b.severity) ||
      a.kind.localeCompare(b.kind) ||
      (a.namespace ?? "").localeCompare(b.namespace ?? "") ||
      a.name.localeCompare(b.name) ||
      a.label.localeCompare(b.label),
  );
}

const severityRank = (severity: ProblemSeverity) => (severity === "error" ? 0 : 1);

/** The namespace whose objects count as cluster components. */
export const componentsNamespace = "kube-system";

export const areaOf = (namespace: string | undefined): ProblemArea =>
  namespace === componentsNamespace ? "components" : "workloads";
