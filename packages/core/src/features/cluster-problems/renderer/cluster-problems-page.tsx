/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { Icon } from "@nibamot/icon";
import { Spinner } from "@nibamot/spinner";
import { withInjectables } from "@ogre-tools/injectable-react";
import { comparer, reaction } from "mobx";
import { observer } from "mobx-react";
import { useEffect } from "react";
import clusterFrameContextForNamespacedResourcesInjectable from "../../../renderer/cluster-frame-context/for-namespaced-resources.injectable";
import eventStoreInjectable from "../../../renderer/components/events/store.injectable";
import kubeSelectedUrlParamInjectable from "../../../renderer/components/kube-detail-params/kube-selected-url.injectable";
import toggleKubeDetailsPaneInjectable from "../../../renderer/components/kube-detail-params/toggle-details.injectable";
import { TabLayout } from "../../../renderer/components/layout/tab-layout";
import { NamespaceSelectFilter } from "../../../renderer/components/namespaces/namespace-select-filter";
import nodeStoreInjectable from "../../../renderer/components/nodes/store.injectable";
import persistentVolumeClaimStoreInjectable from "../../../renderer/components/storage-volume-claims/store.injectable";
import daemonSetStoreInjectable from "../../../renderer/components/workloads-daemonsets/store.injectable";
import deploymentStoreInjectable from "../../../renderer/components/workloads-deployments/store.injectable";
import jobStoreInjectable from "../../../renderer/components/workloads-jobs/store.injectable";
import podStoreInjectable from "../../../renderer/components/workloads-pods/store.injectable";
import statefulSetStoreInjectable from "../../../renderer/components/workloads-statefulsets/store.injectable";
import subscribeStoresInjectable from "../../../renderer/kube-watch-api/subscribe-stores.injectable";
import { certificateProblems } from "../common/find-certificate-problems";
import { sortProblems } from "../common/problem";
import styles from "./cluster-problems-page.module.scss";
import {
  clusterProblemsStateInjectable,
  refreshClusterComponentsInjectable,
  refreshTlsCertificatesInjectable,
} from "./cluster-problems-state.injectable";
import { componentProblemsAndNotes } from "./component-problems";
import { ProblemTable } from "./problem-table";
import { workloadProblems } from "./workload-problems";

import type { ClusterContext } from "../../../renderer/cluster-frame-context/cluster-frame-context";
import type { ToggleKubeDetailsPane } from "../../../renderer/components/kube-detail-params/toggle-details.injectable";
import type { NodeStore } from "../../../renderer/components/nodes/store";
import type { SubscribeStores } from "../../../renderer/kube-watch-api/kube-watch-api";
import type { PageParam } from "../../../renderer/navigation/page-param";
import type { ClusterProblemsState } from "./cluster-problems-state.injectable";
import type { WorkloadStores } from "./workload-problems";

/** How often the parts that are not watched (kube-system, /readyz, certificate requests) are read again. */
export const componentsRefreshMs = 30 * 1000;

/** How often the TLS secrets are read again; certificates change rarely. */
export const certificatesRefreshMs = 5 * 60 * 1000;

const Notes = ({ notes, testId }: { notes: string[]; testId: string }) =>
  notes.length > 0 ? (
    <ul className={styles.notes} data-testid={testId}>
      {notes.map((note) => (
        <li key={note}>
          <Icon small material="visibility_off" className={styles.noteIcon} />
          {note}
        </li>
      ))}
    </ul>
  ) : null;

interface Dependencies extends WorkloadStores {
  subscribeStores: SubscribeStores;
  nodeStore: NodeStore;
  state: ClusterProblemsState;
  clusterContext: ClusterContext;
  refreshClusterComponents: () => Promise<void>;
  refreshTlsCertificates: () => Promise<void>;
  toggleKubeDetailsPane: ToggleKubeDetailsPane;
  kubeSelectedUrlParam: PageParam<string>;
}

const NonInjectedClusterProblemsPage = observer(
  ({
    subscribeStores,
    nodeStore,
    state,
    clusterContext,
    refreshClusterComponents,
    refreshTlsCertificates,
    toggleKubeDetailsPane,
    kubeSelectedUrlParam,
    ...stores
  }: Dependencies) => {
    const { podStore, eventStore, deploymentStore, statefulSetStore, daemonSetStore, jobStore, claimStore } = stores;

    const { components, tlsCertificates, now } = state;

    useEffect(
      () =>
        subscribeStores([
          podStore,
          eventStore,
          deploymentStore,
          statefulSetStore,
          daemonSetStore,
          jobStore,
          claimStore,
          nodeStore,
        ]),
      [
        subscribeStores,
        podStore,
        eventStore,
        deploymentStore,
        statefulSetStore,
        daemonSetStore,
        jobStore,
        claimStore,
        nodeStore,
      ],
    );

    useEffect(() => {
      void refreshClusterComponents();
      const timer = setInterval(() => void refreshClusterComponents(), componentsRefreshMs);

      return () => clearInterval(timer);
    }, [refreshClusterComponents]);

    useEffect(() => {
      const stopFollowingNamespaces = reaction(
        () => clusterContext.contextNamespaces.slice(),
        () => void refreshTlsCertificates(),
        { fireImmediately: true, equals: comparer.shallow },
      );
      const timer = setInterval(() => void refreshTlsCertificates(), certificatesRefreshMs);

      return () => {
        stopFollowingNamespaces();
        clearInterval(timer);
      };
    }, [clusterContext, refreshTlsCertificates]);

    const selected = kubeSelectedUrlParam.get();
    const workloads = workloadProblems(stores, now);
    const { problems: componentProblems, notes } = componentProblemsAndNotes(nodeStore.items, components, now);

    return (
      <TabLayout scrollable>
        <div className={styles.page} data-testid="cluster-problems-page">
          <div className={styles.header}>
            <h5 className={styles.title}>Problems</h5>
            <div className={styles.filter}>
              <NamespaceSelectFilter id="cluster-problems-namespace-select-filter-input" />
            </div>
          </div>

          <section className={styles.section} data-testid="cluster-problems-components">
            <h6 className={styles.sectionTitle}>Cluster components</h6>
            <p className={styles.hint}>
              Nodes and their kubelets, the API server, kubelet certificates and everything in kube-system, whatever
              namespaces are selected.
            </p>
            {!components || !nodeStore.isLoaded ? (
              <Spinner />
            ) : (
              <ProblemTable
                problems={componentProblems}
                selected={selected}
                onOpen={toggleKubeDetailsPane}
                testId="cluster-problems-components-table"
              />
            )}
            <Notes notes={notes} testId="cluster-problems-notes" />
          </section>

          <section className={styles.section} data-testid="cluster-problems-workloads">
            <h6 className={styles.sectionTitle}>Workloads</h6>
            <p className={styles.hint}>
              Pods, Deployments, StatefulSets, DaemonSets, Jobs and PersistentVolumeClaims in the selected namespaces.
            </p>
            {!podStore.isLoaded ? (
              <Spinner />
            ) : (
              <ProblemTable
                problems={workloads}
                selected={selected}
                onOpen={toggleKubeDetailsPane}
                testId="cluster-problems-workloads-table"
              />
            )}
          </section>

          <section className={styles.section} data-testid="cluster-problems-certificates">
            <h6 className={styles.sectionTitle}>TLS certificates</h6>
            <p className={styles.hint}>
              The certificates of the TLS secrets in the selected namespaces that expired, or that end soon for how long
              they were issued.
            </p>
            {!tlsCertificates ? (
              <Spinner />
            ) : (
              <>
                <ProblemTable
                  problems={sortProblems(certificateProblems(tlsCertificates.certificates, now))}
                  selected={selected}
                  onOpen={toggleKubeDetailsPane}
                  testId="cluster-problems-certificates-table"
                />
                <Notes notes={tlsCertificates.notes} testId="cluster-problems-certificates-notes" />
              </>
            )}
          </section>
        </div>
      </TabLayout>
    );
  },
);

export const ClusterProblemsPage = withInjectables<Dependencies>(NonInjectedClusterProblemsPage, {
  getProps: (di) => ({
    subscribeStores: di.inject(subscribeStoresInjectable),
    podStore: di.inject(podStoreInjectable),
    eventStore: di.inject(eventStoreInjectable),
    deploymentStore: di.inject(deploymentStoreInjectable),
    statefulSetStore: di.inject(statefulSetStoreInjectable),
    daemonSetStore: di.inject(daemonSetStoreInjectable),
    jobStore: di.inject(jobStoreInjectable),
    claimStore: di.inject(persistentVolumeClaimStoreInjectable),
    nodeStore: di.inject(nodeStoreInjectable),
    state: di.inject(clusterProblemsStateInjectable),
    clusterContext: di.inject(clusterFrameContextForNamespacedResourcesInjectable),
    refreshClusterComponents: di.inject(refreshClusterComponentsInjectable),
    refreshTlsCertificates: di.inject(refreshTlsCertificatesInjectable),
    toggleKubeDetailsPane: di.inject(toggleKubeDetailsPaneInjectable),
    kubeSelectedUrlParam: di.inject(kubeSelectedUrlParamInjectable),
  }),
});
