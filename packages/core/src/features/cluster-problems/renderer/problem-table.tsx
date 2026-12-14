/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { Icon } from "@nibamot/icon";
import { cssNames, prevDefault } from "@nibamot/utilities";
import styles from "./cluster-problems-page.module.scss";

import type { Problem } from "../common/problem";

export interface ProblemTableProps {
  problems: Problem[];
  /** The selfLink of the object whose details are open. */
  selected?: string;
  onOpen: (selfLink: string) => void;
  testId: string;
}

export const ProblemTable = ({ problems, selected, onOpen, testId }: ProblemTableProps) => {
  if (problems.length === 0) {
    return (
      <p className={styles.healthy} data-testid={`${testId}-empty`}>
        <Icon small material="check_circle" className={styles.healthyIcon} />
        No problems found.
      </p>
    );
  }

  return (
    <table className={styles.table} data-testid={testId}>
      <thead>
        <tr>
          <th className={styles.severityColumn} aria-label="Severity" />
          <th>Problem</th>
          <th>Kind</th>
          <th>Namespace</th>
          <th>Name</th>
          <th>Details</th>
        </tr>
      </thead>
      <tbody>
        {problems.map((problem) => {
          const { selfLink } = problem;

          return (
            <tr
              key={problem.key}
              className={cssNames(styles[problem.severity], {
                [styles.openable]: Boolean(selfLink),
                [styles.selected]: Boolean(selfLink) && selfLink === selected,
              })}
              // Prevented, so the details drawer does not take the same click for one outside it and close
              onClick={selfLink ? prevDefault(() => onOpen(selfLink)) : undefined}
              data-testid="cluster-problem"
            >
              <td className={styles.severityColumn}>
                <Icon
                  small
                  material={problem.severity === "error" ? "error" : "warning"}
                  className={styles.severityIcon}
                />
              </td>
              <td className={styles.label}>{problem.label}</td>
              <td>{problem.kind}</td>
              <td>{problem.namespace ?? ""}</td>
              <td className={styles.name}>{problem.name}</td>
              <td className={styles.summary}>{problem.summary}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
};
