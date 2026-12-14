/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { Icon } from "@nibamot/icon";
import { Spinner } from "@nibamot/spinner";
import { withInjectables } from "@ogre-tools/injectable-react";
import { observer } from "mobx-react";
import { useEffect, useState } from "react";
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
import styles from "./cluster-problems-page.module.scss";
import { componentProblemsAndNotes } from "./component-problems";
import loadClusterComponentsInjectable from "./load-cluster-components.injectable";
import { ProblemTable } from "./problem-table";
import { workloadProblems } from "./workload-problems";

import type { ToggleKubeDetailsPane } from "../../../renderer/components/kube-detail-params/toggle-details.injectable";
import type { NodeStore } from "../../../renderer/components/nodes/store";
import type { SubscribeStores } from "../../../renderer/kube-watch-api/kube-watch-api";
import type { PageParam } from "../../../renderer/navigation/page-param";
import type { ClusterComponents, LoadClusterComponents } from "./load-cluster-components.injectable";
import type { WorkloadStores } from "./workload-problems";

/** How often the parts that are not watched (kube-system, /readyz, certificate requests) are read again. */
export const componentsRefreshMs = 30 * 1000;

interface Dependencies extends WorkloadStores {
  subscribeStores: SubscribeStores;
  nodeStore: NodeStore;
  loadClusterComponents: LoadClusterComponents;
  toggleKubeDetailsPane: ToggleKubeDetailsPane;
  kubeSelectedUrlParam: PageParam<string>;
}

const NonInjectedClusterProblemsPage = observer(
  ({
    subscribeStores,
    nodeStore,
    loadClusterComponents,
    toggleKubeDetailsPane,
    kubeSelectedUrlParam,
    ...stores
  }: Dependencies) => {
    const { podStore, eventStore, deploymentStore, statefulSetStore, daemonSetStore, jobStore, claimStore } = stores;

    const [components, setComponents] = useState<ClusterComponents | undefined>(undefined);
    const [now, setNow] = useState(() => new Date());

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
      let current = true;

      const refresh = async () => {
        const loaded = await loadClusterComponents();

        if (current) {
          setComponents(loaded);
          setNow(new Date());
        }
      };

      void refresh();
      const timer = setInterval(() => void refresh(), componentsRefreshMs);

      return () => {
        current = false;
        clearInterval(timer);
      };
    }, [loadClusterComponents]);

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
            {notes.length > 0 && (
              <ul className={styles.notes} data-testid="cluster-problems-notes">
                {notes.map((note) => (
                  <li key={note}>
                    <Icon small material="visibility_off" className={styles.noteIcon} />
                    {note}
                  </li>
                ))}
              </ul>
            )}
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
    loadClusterComponents: di.inject(loadClusterComponentsInjectable),
    toggleKubeDetailsPane: di.inject(toggleKubeDetailsPaneInjectable),
    kubeSelectedUrlParam: di.inject(kubeSelectedUrlParamInjectable),
  }),
});
