/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { Icon } from "@nibamot/icon";
import { Pod } from "@nibamot/kube-object";
import { cssNames } from "@nibamot/utilities";
import { withInjectables } from "@ogre-tools/injectable-react";
import { observer } from "mobx-react";
import { useEffect } from "react";
import { DrawerTitle } from "../../../renderer/components/drawer";
import { ReactiveDuration } from "../../../renderer/components/duration/reactive-duration";
import eventStoreInjectable from "../../../renderer/components/events/store.injectable";
import currentKubeObjectInDetailsInjectable from "../../../renderer/components/kube-object-details/current-kube-object-in-details.injectable";
import subscribeStoresInjectable from "../../../renderer/kube-watch-api/subscribe-stores.injectable";
import { diagnosePod } from "../common/diagnose-pod";
import { FindingActions } from "./finding-actions";
import styles from "./pod-diagnosis.module.scss";
import { PreviousLogs } from "./previous-logs";

import type { KubeEvent, KubeObject } from "@nibamot/kube-object";

import type { KubeObjectDetailsProps } from "../../../renderer/components/kube-object-details";
import type { SubscribeStores } from "../../../renderer/kube-watch-api/kube-watch-api";
import type { Finding } from "../common/diagnose-pod";

export interface PodDiagnosisProps extends KubeObjectDetailsProps<KubeObject> {}

interface Dependencies {
  getEventsByObject: (object: KubeObject) => KubeEvent[];
  subscribeToEvents: () => () => void;
  isDeleted: () => boolean;
}

const NonInjectedPodDiagnosis = observer(
  ({ object, getEventsByObject, subscribeToEvents, isDeleted }: PodDiagnosisProps & Dependencies) => {
    useEffect(() => subscribeToEvents(), []);

    if (!(object instanceof Pod)) {
      return null;
    }

    const findings = diagnosePod(object, getEventsByObject(object));

    // A healthy pod shows nothing, so its drawer looks the same as before
    if (findings.length === 0) {
      return null;
    }

    const deleted = isDeleted();

    return (
      <section className={styles.diagnosis} data-testid="pod-diagnosis">
        <DrawerTitle>Diagnosis</DrawerTitle>
        {findings.map((finding) => (
          <FindingView
            key={`${finding.kind}:${finding.container ?? ""}`}
            finding={finding}
            pod={object}
            deleted={deleted}
          />
        ))}
      </section>
    );
  },
);

const FindingView = ({ finding, pod, deleted }: { finding: Finding; pod: Pod; deleted: boolean }) => (
  <div className={cssNames(styles.finding, styles[finding.severity])} data-testid={`pod-diagnosis-${finding.kind}`}>
    <div className={styles.summary}>
      <Icon small material={finding.severity === "error" ? "error" : "warning"} className={styles.icon} />
      <span>{finding.summary}</span>
    </div>
    {finding.details.length > 0 && (
      <ul className={styles.details}>
        {finding.details.map((detail) => (
          <li key={detail}>{detail}</li>
        ))}
      </ul>
    )}
    {finding.events.length > 0 && (
      <ul className={styles.events} aria-label="Related warnings">
        {finding.events.map((event) => (
          <li key={`${event.reason}:${event.message}`}>
            <span className={styles.reason}>{event.reason}</span> <span>{event.message}</span>{" "}
            <span className={styles.meta}>
              ({event.count > 1 ? `x${event.count}, ` : ""}
              {event.lastSeen ? (
                <>
                  <ReactiveDuration timestamp={event.lastSeen} compact /> ago
                </>
              ) : (
                "time unknown"
              )}
              )
            </span>
          </li>
        ))}
      </ul>
    )}
    {finding.crashLogs && finding.container && (
      <PreviousLogs pod={pod} container={finding.container} instance={finding.crashLogs} />
    )}
    <FindingActions pod={pod} finding={finding} deleted={deleted} />
  </div>
);

export const PodDiagnosis = withInjectables<Dependencies, PodDiagnosisProps>(NonInjectedPodDiagnosis, {
  getProps: (di, props) => {
    const eventStore = di.inject(eventStoreInjectable);
    const currentKubeObject = di.inject(currentKubeObjectInDetailsInjectable);
    const subscribeStores: SubscribeStores = di.inject(subscribeStoresInjectable);

    return {
      ...props,
      getEventsByObject: (object) => eventStore.getEventsByObject(object),
      subscribeToEvents: () => subscribeStores([eventStore]),
      isDeleted: () => Boolean(currentKubeObject.value.get()?.deleted),
    };
  },
});
