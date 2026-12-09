/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import "@testing-library/jest-dom/vitest";

import { screen } from "@testing-library/react";
import { computed, observable } from "mobx";
import * as selectEvent from "react-select-event";
import hostedClusterIdInjectable from "../../../renderer/cluster-frame-context/hosted-cluster-id.injectable";
import getResourceDetailsUrlInjectable from "../../../renderer/components/helm-releases/release-details/release-details-model/get-resource-details-url.injectable";
import requestDetailedHelmReleaseInjectable from "../../../renderer/components/helm-releases/release-details/release-details-model/request-detailed-helm-release.injectable";
import releasesInjectable from "../../../renderer/components/helm-releases/releases.injectable";
import { renderFor } from "../../../renderer/components/test-utils/renderFor";
import { getDiForUnitTesting } from "../../../renderer/getDiForUnitTesting";
import navigateToReleaseMapInjectable from "../common/navigate-to-release-map.injectable";
import loadLiveReleaseInjectable from "./load-live-release.injectable";
import { ReleaseMapPage } from "./release-map-page";
import releaseMapRouteParametersInjectable from "./release-map-route-parameters.injectable";

import type { Mock } from "vitest";

import type { HelmRelease } from "../../../common/k8s-api/endpoints/helm-releases.api";
import type { RequestDetailedHelmRelease } from "../../../renderer/components/helm-releases/release-details/release-details-model/request-detailed-helm-release.injectable";
import type { NavigateToReleaseMap } from "../common/navigate-to-release-map.injectable";
import type { MapResource } from "../common/resource-graph";

vi.mock("../../../renderer/components/namespaces/namespace-select-filter", () => ({
  NamespaceSelectFilter: () => null,
}));

vi.mock("../../../renderer/components/layout/siblings-in-tab-layout", () => ({
  SiblingsInTabLayout: ({ children }: { children: React.ReactNode }) => children,
}));

const release = (name: string, namespace: string) =>
  ({ getName: () => name, getNs: () => namespace, getChart: () => "shop" }) as HelmRelease;

describe("<ReleaseMapPage />", () => {
  const selected = observable.box<{ namespace?: string; name?: string }>({});
  let navigate: Mock<NavigateToReleaseMap>;
  let request: ReturnType<typeof vi.fn>;

  const renderPage = () => {
    const di = getDiForUnitTesting();

    navigate = vi.fn<NavigateToReleaseMap>();
    request = vi.fn(async () => ({
      callWasSuccessful: true,
      response: {
        details: {
          resources: [{ kind: "ConfigMap", apiVersion: "v1", metadata: { name: "settings" } }],
        },
      },
    }));

    di.override(hostedClusterIdInjectable, () => "some-cluster");
    di.override(releasesInjectable, () => ({
      value: computed(() => [release("web", "shop"), release("db", "data")]),
      pending: computed(() => false),
    }));
    di.override(releaseMapRouteParametersInjectable, () => ({
      namespace: computed(() => selected.get().namespace),
      name: computed(() => selected.get().name),
    }));
    di.override(navigateToReleaseMapInjectable, () => navigate);
    di.override(getResourceDetailsUrlInjectable, () => () => "/details");
    di.override(requestDetailedHelmReleaseInjectable, () => request as unknown as RequestDetailedHelmRelease);
    di.override(loadLiveReleaseInjectable, () => async (manifests: MapResource[]) => ({
      resources: manifests.map((manifest) => ({ ...manifest, metadata: { ...manifest.metadata, namespace: "shop" } })),
      podsByWorkload: new Map(),
      failures: [],
    }));

    return renderFor(di)(<ReleaseMapPage />);
  };

  beforeEach(() => {
    selected.set({});
  });

  it("asks for a release, and opens the one chosen", async () => {
    renderPage();

    expect(
      screen.getByText("Choose a Helm release to see its resources and how they refer to one another."),
    ).toBeInTheDocument();
    expect(request).not.toHaveBeenCalled();

    selectEvent.openMenu(screen.getByRole("combobox"));
    (await screen.findByText("web (shop, shop)")).click();

    expect(navigate).toHaveBeenCalledWith({ namespace: "shop", name: "web" });
  });

  it("draws the map of the release in the path", async () => {
    selected.set({ namespace: "shop", name: "web" });
    renderPage();

    expect(await screen.findByTestId("helm-release-resource-map")).toBeInTheDocument();
    expect(request).toHaveBeenCalledWith({ clusterId: "some-cluster", namespace: "shop", releaseName: "web" });
    expect(screen.getByTestId("helm-release-map-node-ConfigMap/shop/settings")).toBeInTheDocument();
  });
});
