/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { Icon } from "@nibamot/icon";
import { withTooltip } from "@nibamot/tooltip";
import { cssNames } from "@nibamot/utilities";
import { findingLabels } from "../common/diagnose-pod";
import styles from "./pod-diagnosis-cell.module.scss";

import type { StrictReactNode } from "@nibamot/utilities";

import type React from "react";

import type { Finding } from "../common/diagnose-pod";

/** The most serious finding as a few words, naming its container when it has one. */
export function findingLabel(finding: Finding): string {
  const label = findingLabels[finding.kind];

  return finding.container ? `${label}: ${finding.container}` : label;
}

/** Sorts errors first, then warnings, then healthy pods; alike pods sort by label. */
export function diagnosisSortKey(findings: Finding[]): [number, string] {
  const [first] = findings;

  if (!first) {
    return [2, ""];
  }

  return [first.severity === "error" ? 0 : 1, findingLabel(first)];
}

interface LabelProps extends React.HTMLAttributes<HTMLSpanElement> {
  children?: StrictReactNode;
}

const Label = withTooltip((props: LabelProps) => <span {...props} />);

export const PodDiagnosisCell = ({ findings }: { findings: Finding[] }) => {
  const [first] = findings;

  if (!first) {
    return null;
  }

  return (
    <Label
      className={cssNames(styles.cell, styles[first.severity])}
      tooltip={{
        children: (
          <ul className={styles.tooltip}>
            {findings.map((finding) => (
              <li key={`${finding.kind}:${finding.container ?? ""}`}>{finding.summary}</li>
            ))}
          </ul>
        ),
      }}
      data-testid="pod-diagnosis-cell"
    >
      <Icon small material={first.severity === "error" ? "error" : "warning"} className={styles.icon} />
      <span className={styles.text}>{findingLabel(first)}</span>
      {findings.length > 1 && <span className={styles.more}>+{findings.length - 1}</span>}
    </Label>
  );
};
