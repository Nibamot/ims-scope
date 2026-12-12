/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { podListLayoutColumnInjectionToken } from "@nibamot/list-layout";
import { getInjectable } from "@ogre-tools/injectable";
import { observer } from "mobx-react";
import eventStoreInjectable from "../../../renderer/components/events/store.injectable";
import userPreferencesStateInjectable from "../../user-preferences/common/state.injectable";
import { diagnosePod } from "../common/diagnose-pod";
import { diagnosisSortKey, PodDiagnosisCell } from "./pod-diagnosis-cell";
import styles from "./pod-diagnosis-cell.module.scss";

import type { Pod } from "@nibamot/kube-object";

const columnId = "diagnosis";

/**
 * The pods list column naming each pod's most serious problem. The list already watches the
 * events, which the diagnosis reads. With the diagnosis turned off in the preferences the cells
 * stay empty.
 */
const podDiagnosisColumnInjectable = getInjectable({
  id: "pod-diagnosis-column",
  instantiate: (di) => {
    const eventStore = di.inject(eventStoreInjectable);
    const preferences = di.inject(userPreferencesStateInjectable);

    const findingsOf = (pod: Pod) =>
      preferences.showPodDiagnosis ? diagnosePod(pod, eventStore.getEventsByObject(pod)) : [];

    // Its own observer, so an event only re-renders the cells it changes
    const Cell = observer(({ pod }: { pod: Pod }) => <PodDiagnosisCell findings={findingsOf(pod)} />);

    return {
      id: columnId,
      kind: "Pod",
      apiVersion: "v1",
      // Just after the status (5), before the logs button (0)
      priority: 4,
      content: (pod: Pod) => <Cell pod={pod} />,
      header: { title: "Diagnosis", className: styles.column, sortBy: columnId, id: columnId },
      sortingCallBack: (pod: Pod) => diagnosisSortKey(findingsOf(pod)),
    };
  },
  injectionToken: podListLayoutColumnInjectionToken,
});

export default podDiagnosisColumnInjectable;
