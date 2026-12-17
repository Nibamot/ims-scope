/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { loggerInjectionToken } from "@nibamot/logger";
import { disposer, noop } from "@nibamot/utilities";
import { getInjectable } from "@ogre-tools/injectable";
import { autorun, comparer, reaction, runInAction } from "mobx";
import eventStoreInjectable from "../../../renderer/components/events/store.injectable";
import nodeStoreInjectable from "../../../renderer/components/nodes/store.injectable";
import persistentVolumeClaimStoreInjectable from "../../../renderer/components/storage-volume-claims/store.injectable";
import daemonSetStoreInjectable from "../../../renderer/components/workloads-daemonsets/store.injectable";
import deploymentStoreInjectable from "../../../renderer/components/workloads-deployments/store.injectable";
import jobStoreInjectable from "../../../renderer/components/workloads-jobs/store.injectable";
import podStoreInjectable from "../../../renderer/components/workloads-pods/store.injectable";
import statefulSetStoreInjectable from "../../../renderer/components/workloads-statefulsets/store.injectable";
import subscribeStoresInjectable from "../../../renderer/kube-watch-api/subscribe-stores.injectable";
import { shouldShowResourceInjectionToken } from "../../cluster/showing-kube-resources/common/allowed-resources-injection-token";
import { certificateProblems } from "../common/find-certificate-problems";
import {
  clusterProblemsStateInjectable,
  refreshClusterComponentsInjectable,
} from "./cluster-problems-state.injectable";
import { componentProblemsAndNotes } from "./component-problems";
import { workloadProblems } from "./workload-problems";

import type { Disposer } from "@nibamot/utilities";

/** How often the parts that are not watched are read again while the Problems page is closed. */
export const backgroundRefreshMs = 2 * 60 * 1000;

/** The least time between two counts, so that a busy cluster is not diagnosed on every change. */
export const countDelayMs = 2 * 1000;

/**
 * Keeps the number of problems up to date for as long as the cluster is open, whatever page is
 * shown. It watches only what the user may list: the API client notifies of every refused request,
 * and nobody asked for these.
 */
const watchClusterProblemsInjectable = getInjectable({
  id: "watch-cluster-problems",
  instantiate: (di) => (): Disposer => {
    const logger = di.inject(loggerInjectionToken);
    const subscribeStores = di.inject(subscribeStoresInjectable);
    const state = di.inject(clusterProblemsStateInjectable);
    const refreshClusterComponents = di.inject(refreshClusterComponentsInjectable);
    const nodeStore = di.inject(nodeStoreInjectable);
    const stores = {
      podStore: di.inject(podStoreInjectable),
      eventStore: di.inject(eventStoreInjectable),
      deploymentStore: di.inject(deploymentStoreInjectable),
      statefulSetStore: di.inject(statefulSetStoreInjectable),
      daemonSetStore: di.inject(daemonSetStoreInjectable),
      jobStore: di.inject(jobStoreInjectable),
      claimStore: di.inject(persistentVolumeClaimStoreInjectable),
    };
    const watched = [
      { store: nodeStore, apiName: "nodes", group: "", namespaced: false },
      { store: stores.podStore, apiName: "pods", group: "", namespaced: true },
      { store: stores.eventStore, apiName: "events", group: "", namespaced: true },
      { store: stores.claimStore, apiName: "persistentvolumeclaims", group: "", namespaced: true },
      { store: stores.deploymentStore, apiName: "deployments", group: "apps", namespaced: true },
      { store: stores.statefulSetStore, apiName: "statefulsets", group: "apps", namespaced: true },
      { store: stores.daemonSetStore, apiName: "daemonsets", group: "apps", namespaced: true },
      { store: stores.jobStore, apiName: "jobs", group: "batch", namespaced: true },
    ].map(({ store, ...resource }) => ({ store, allowed: di.inject(shouldShowResourceInjectionToken, resource) }));

    let unsubscribe: Disposer = noop;

    const stopSubscribing = reaction(
      () => watched.filter(({ allowed }) => allowed.get()).map(({ store }) => store),
      (allowedStores) => {
        const previous = unsubscribe;

        unsubscribe = subscribeStores(allowedStores, {
          onLoadFailure: (error) => logger.warn(`[CLUSTER-PROBLEMS]: could not load what to count: ${String(error)}`),
        });
        // After subscribing again, so that a store in both is not loaded anew
        previous();
      },
      { fireImmediately: true, equals: comparer.shallow },
    );

    void refreshClusterComponents();
    const timer = setInterval(() => void refreshClusterComponents(), backgroundRefreshMs);

    const stopCounting = autorun(
      () => {
        if (!state.components) {
          return;
        }

        const problems = [
          ...componentProblemsAndNotes(nodeStore.items, state.components, state.now).problems,
          ...workloadProblems(stores, state.now),
          ...certificateProblems(state.tlsCertificates?.certificates ?? [], state.now),
        ];
        const errors = problems.filter(({ severity }) => severity === "error").length;

        runInAction(() => {
          state.count = { errors, warnings: problems.length - errors };
        });
      },
      { delay: countDelayMs },
    );

    return disposer(
      stopSubscribing,
      () => unsubscribe(),
      () => clearInterval(timer),
      stopCounting,
    );
  },
});

export default watchClusterProblemsInjectable;
