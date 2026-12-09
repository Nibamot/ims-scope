/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import "@testing-library/jest-dom/vitest";

import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import getResourceDetailsUrlInjectable from "../../../renderer/components/helm-releases/release-details/release-details-model/get-resource-details-url.injectable";
import { renderFor } from "../../../renderer/components/test-utils/renderFor";
import { getDiForUnitTesting } from "../../../renderer/getDiForUnitTesting";
import loadLiveReleaseInjectable from "./load-live-release.injectable";
import { ReleaseResourceMap } from "./release-resource-map";

import type { MapResource } from "../common/resource-graph";
import type { LoadLiveRelease } from "./load-live-release.injectable";

const manifests: MapResource[] = [
  {
    kind: "Service",
    apiVersion: "v1",
    metadata: { name: "web" },
    spec: { selector: { app: "web" } },
  },
  {
    kind: "Deployment",
    apiVersion: "apps/v1",
    metadata: { name: "web" },
    spec: {
      replicas: 1,
      selector: { matchLabels: { app: "web" } },
      template: { metadata: { labels: { app: "web" } } },
    },
  },
];

describe("<ReleaseResourceMap />", () => {
  let resolveLive: (live: Awaited<ReturnType<LoadLiveRelease>>) => void;
  let loadLiveRelease: ReturnType<typeof vi.fn>;

  const renderMap = () => {
    const di = getDiForUnitTesting();

    loadLiveRelease = vi.fn(
      () =>
        new Promise((resolve) => {
          resolveLive = resolve;
        }),
    );
    di.override(loadLiveReleaseInjectable, () => loadLiveRelease as unknown as LoadLiveRelease);
    di.override(
      getResourceDetailsUrlInjectable,
      () => (kind: string, _apiVersion: string, namespace: string | undefined, name: string) =>
        `/details/${kind}/${namespace}/${name}`,
    );

    return renderFor(di)(<ReleaseResourceMap resources={manifests} namespace="shop" release="web" />);
  };

  it("draws the manifest in the release's namespace until the cluster answers, then adds the live pods", async () => {
    renderMap();

    expect(loadLiveRelease).toHaveBeenCalledWith(manifests, "shop");
    expect(screen.getByText("Reading the resources from the cluster...")).toBeInTheDocument();
    expect(within(screen.getByTestId("helm-release-map-node-Service/shop/web")).getByRole("link")).toHaveAttribute(
      "href",
      "/details/Service/shop/web",
    );

    const live = manifests.map((manifest) => ({
      ...manifest,
      metadata: { ...manifest.metadata, namespace: "shop", uid: `${manifest.kind}-uid` },
    }));

    resolveLive({
      failures: ["Secret web: secrets is forbidden"],
      resources: live,
      podsByWorkload: new Map([
        [
          "Deployment/shop/web",
          [
            {
              kind: "Pod",
              apiVersion: "v1",
              metadata: { name: "web-abc", namespace: "shop" },
              status: { phase: "Running", containerStatuses: [{ ready: true }] },
            },
          ],
        ],
      ]),
    });

    const pod = await screen.findByTestId("helm-release-map-pod-shop/web-abc");

    expect(pod).toHaveAttribute("href", "/details/Pod/shop/web-abc");
    expect(pod).toHaveAttribute("title", "Pod web-abc (Running)");
    expect(screen.getByTestId("helm-release-resource-map-failures")).toHaveTextContent(
      "Secret web: secrets is forbidden",
    );
    expect(screen.queryByText("Reading the resources from the cluster...")).not.toBeInTheDocument();
  });

  it("draws what the release created in the cluster dashed, and says why", async () => {
    renderMap();

    expect(screen.queryByTestId("helm-release-resource-map-created-legend")).not.toBeInTheDocument();

    resolveLive({
      failures: [],
      resources: [
        ...manifests.map((manifest) => ({ ...manifest, metadata: { ...manifest.metadata, namespace: "shop" } })),
        {
          kind: "ConfigMap",
          apiVersion: "v1",
          metadata: {
            name: "web-generated",
            namespace: "shop",
            ownerReferences: [{ kind: "Deployment", name: "web" }],
          },
          createdBy: "Deployment web",
        },
      ],
      podsByWorkload: new Map(),
    });

    const created = await screen.findByTestId("helm-release-map-node-ConfigMap/shop/web-generated");

    expect(created.className).toContain("created");
    expect(within(created).getByRole("link")).toHaveAttribute(
      "title",
      "ConfigMap shop/web-generated\nCreated by Deployment web, not part of the chart",
    );
    expect(screen.getByTestId("helm-release-resource-map-created-legend")).toBeInTheDocument();
  });

  it("opens the map full-size, and closes it when a resource is opened from it", async () => {
    const user = userEvent.setup();

    renderMap();
    await user.click(screen.getByTestId("helm-release-resource-map-expand"));

    const dialog = await screen.findByTestId("helm-release-resource-map-dialog");

    expect(within(dialog).getByText("Resources of web")).toBeInTheDocument();

    await user.click(within(within(dialog).getByTestId("helm-release-map-node-Deployment/shop/web")).getByRole("link"));

    await waitFor(() => expect(screen.queryByTestId("helm-release-resource-map-dialog")).not.toBeInTheDocument());
  });
});
