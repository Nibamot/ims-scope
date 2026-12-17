/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { cssNames } from "@nibamot/utilities";
import { withInjectables } from "@ogre-tools/injectable-react";
import { observer } from "mobx-react";
import { useEffect } from "react";
import { clusterProblemsStateInjectable } from "./cluster-problems-state.injectable";
import styles from "./problem-count-badge.module.scss";
import watchClusterProblemsInjectable from "./watch-cluster-problems.injectable";

import type { Disposer } from "@nibamot/utilities";

import type { ClusterProblemsState } from "./cluster-problems-state.injectable";

interface Dependencies {
  state: ClusterProblemsState;
  watchClusterProblems: () => Disposer;
}

const plural = (count: number, what: string) => `${count} ${what}${count === 1 ? "" : "s"}`;

/** The number of problems next to the sidebar item, and what keeps it up to date while it is there. */
const NonInjectedProblemCountBadge = observer(({ state, watchClusterProblems }: Dependencies) => {
  useEffect(() => watchClusterProblems(), [watchClusterProblems]);

  const { errors, warnings } = state.count ?? { errors: 0, warnings: 0 };
  const total = errors + warnings;

  if (total === 0) {
    return null;
  }

  const description = `${plural(errors, "error")}, ${plural(warnings, "warning")}`;

  return (
    <span
      className={cssNames(styles.badge, errors > 0 ? styles.error : styles.warning)}
      title={description}
      aria-label={description}
      role="status"
      data-testid="cluster-problem-count"
    >
      {total > 999 ? "999+" : total}
    </span>
  );
});

export const ProblemCountBadge = withInjectables<Dependencies>(NonInjectedProblemCountBadge, {
  getProps: (di) => ({
    state: di.inject(clusterProblemsStateInjectable),
    watchClusterProblems: di.inject(watchClusterProblemsInjectable),
  }),
});
