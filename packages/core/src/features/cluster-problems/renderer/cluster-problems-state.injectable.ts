/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { getInjectable } from "@ogre-tools/injectable";
import { action, observable } from "mobx";
import loadClusterComponentsInjectable from "./load-cluster-components.injectable";
import loadTlsCertificatesInjectable from "./load-tls-certificates.injectable";

import type { ClusterComponents } from "./load-cluster-components.injectable";
import type { TlsCertificates } from "./load-tls-certificates.injectable";

export interface ProblemCount {
  errors: number;
  warnings: number;
}

export interface ClusterProblemsState {
  /** What was last read of the parts that are not watched. */
  components: ClusterComponents | undefined;
  /** Read only while the Problems page is open. */
  tlsCertificates: TlsCertificates | undefined;
  /** When something was last read: the time the rules judge by. */
  now: Date;
  /** What the sidebar shows; not known until the cluster has been read. */
  count: ProblemCount | undefined;
}

/** What the Problems page and the count in the sidebar share, so that they agree. */
export const clusterProblemsStateInjectable = getInjectable({
  id: "cluster-problems-state",
  instantiate: () =>
    observable.object<ClusterProblemsState>(
      { components: undefined, tlsCertificates: undefined, now: new Date(), count: undefined },
      {},
      { deep: false },
    ),
});

export const refreshClusterComponentsInjectable = getInjectable({
  id: "refresh-cluster-components",
  instantiate: (di) => {
    const state = di.inject(clusterProblemsStateInjectable);
    const load = di.inject(loadClusterComponentsInjectable);
    let running: Promise<void> | undefined;

    // The page and the sidebar ask on their own; a read under way serves both
    return () =>
      (running ??= load()
        .then(
          action((components) => {
            state.components = components;
            state.now = new Date();
          }),
        )
        .finally(() => {
          running = undefined;
        }));
  },
});

export const refreshTlsCertificatesInjectable = getInjectable({
  id: "refresh-tls-certificates",
  instantiate: (di) => {
    const state = di.inject(clusterProblemsStateInjectable);
    const load = di.inject(loadTlsCertificatesInjectable);
    let latest = 0;

    // Not shared: one under way may be for the namespaces selected before
    return async () => {
      const request = ++latest;
      const tlsCertificates = await load();

      if (request === latest) {
        action(() => {
          state.tlsCertificates = tlsCertificates;
          state.now = new Date();
        })();
      }
    };
  },
});
