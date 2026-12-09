/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { Spinner } from "@nibamot/spinner";
import { withInjectables } from "@ogre-tools/injectable-react";
import { observer } from "mobx-react";
import { useEffect, useState } from "react";
import hostedClusterIdInjectable from "../../../renderer/cluster-frame-context/hosted-cluster-id.injectable";
import requestDetailedHelmReleaseInjectable from "../../../renderer/components/helm-releases/release-details/release-details-model/request-detailed-helm-release.injectable";
import releasesInjectable from "../../../renderer/components/helm-releases/releases.injectable";
import { SiblingsInTabLayout } from "../../../renderer/components/layout/siblings-in-tab-layout";
import { NamespaceSelectFilter } from "../../../renderer/components/namespaces/namespace-select-filter";
import { Select } from "../../../renderer/components/select";
import navigateToReleaseMapInjectable from "../common/navigate-to-release-map.injectable";
import styles from "./release-map-page.module.scss";
import releaseMapRouteParametersInjectable from "./release-map-route-parameters.injectable";
import { ReleaseResourceMap } from "./release-resource-map";

import type { IComputedValue } from "mobx";

import type { HelmRelease } from "../../../common/k8s-api/endpoints/helm-releases.api";
import type { IAsyncComputed } from "../../../common/utils/async-computed";
import type { RequestDetailedHelmRelease } from "../../../renderer/components/helm-releases/release-details/release-details-model/request-detailed-helm-release.injectable";
import type { SelectOption } from "../../../renderer/components/select";
import type { NavigateToReleaseMap } from "../common/navigate-to-release-map.injectable";
import type { MapResource } from "../common/resource-graph";

interface Dependencies {
  releases: IAsyncComputed<HelmRelease[]>;
  selected: { namespace: IComputedValue<string | undefined>; name: IComputedValue<string | undefined> };
  navigateToReleaseMap: NavigateToReleaseMap;
  requestDetailedHelmRelease: RequestDetailedHelmRelease;
  clusterId: string;
}

type Loaded =
  | { status: "loading" }
  | { status: "loaded"; resources: MapResource[] }
  | { status: "failed"; error: string };

const keyOf = (namespace: string, name: string) => `${namespace}/${name}`;

const NonInjectedReleaseMapPage = observer(
  ({ releases, selected, navigateToReleaseMap, requestDetailedHelmRelease, clusterId }: Dependencies) => {
    const namespace = selected.namespace.get();
    const name = selected.name.get();
    const [loaded, setLoaded] = useState<Loaded>({ status: "loading" });

    useEffect(() => {
      if (!namespace || !name) {
        return;
      }

      let current = true;

      setLoaded({ status: "loading" });
      requestDetailedHelmRelease({ clusterId, namespace, releaseName: name }).then((result) => {
        if (!current) return;

        setLoaded(
          result.callWasSuccessful
            ? { status: "loaded", resources: (result.response.details.resources ?? []) as MapResource[] }
            : { status: "failed", error: String(result.error) },
        );
      });

      return () => {
        current = false;
      };
    }, [namespace, name, clusterId, requestDetailedHelmRelease]);

    const options: SelectOption<string>[] = releases.value
      .get()
      .map((release) => ({
        value: keyOf(release.getNs(), release.getName()),
        label: `${release.getName()} (${release.getNs()}, ${release.getChart()})`,
      }))
      .sort((a, b) => a.value.localeCompare(b.value));
    const value = namespace && name ? keyOf(namespace, name) : undefined;

    return (
      <SiblingsInTabLayout scrollable>
        <div className={styles.page} data-testid="page-for-release-map">
          <div className={styles.header}>
            <h5 className={styles.title}>Release Map</h5>
            <div className={styles.release}>
              <Select<string, SelectOption<string>, false>
                id="release-map-release-select"
                themeName="lens"
                placeholder={releases.pending.get() ? "Loading the Helm releases..." : "Choose a Helm release"}
                options={options}
                value={value ?? null}
                onChange={(option) => {
                  if (option) {
                    const [releaseNamespace, ...rest] = option.value.split("/");

                    navigateToReleaseMap({ namespace: releaseNamespace, name: rest.join("/") });
                  }
                }}
              />
            </div>
            <NamespaceSelectFilter id="release-map-namespace-select-filter-input" />
          </div>

          {!namespace || !name ? (
            <p className={styles.hint}>
              {!releases.pending.get() && options.length === 0
                ? "There are no Helm releases in the selected namespaces."
                : "Choose a Helm release to see its resources and how they refer to one another."}
            </p>
          ) : loaded.status === "loading" ? (
            <Spinner center />
          ) : loaded.status === "failed" ? (
            <p className={styles.failure}>
              Could not read the release {name}: {loaded.error}
            </p>
          ) : (
            <ReleaseResourceMap key={value} resources={loaded.resources} namespace={namespace} release={name} />
          )}
        </div>
      </SiblingsInTabLayout>
    );
  },
);

export const ReleaseMapPage = withInjectables<Dependencies>(NonInjectedReleaseMapPage, {
  getProps: (di) => ({
    releases: di.inject(releasesInjectable),
    selected: di.inject(releaseMapRouteParametersInjectable),
    navigateToReleaseMap: di.inject(navigateToReleaseMapInjectable),
    requestDetailedHelmRelease: di.inject(requestDetailedHelmReleaseInjectable),
    clusterId: di.inject(hostedClusterIdInjectable) as string,
  }),
});
