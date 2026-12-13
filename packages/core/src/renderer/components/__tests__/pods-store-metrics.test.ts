/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { podMetricsApiInjectable } from "@nibamot/kube-api-specifics";
import { PodMetrics } from "@nibamot/kube-object";
import { beforeEach, describe, expect, it } from "vitest";
import { mock } from "vitest-mock-extended";
import directoryForKubeConfigsInjectable from "../../../common/app-paths/directory-for-kube-configs/directory-for-kube-configs.injectable";
import directoryForUserDataInjectable from "../../../common/app-paths/directory-for-user-data/directory-for-user-data.injectable";
import { Cluster } from "../../../common/cluster/cluster";
import clusterFrameContextForNamespacedResourcesInjectable from "../../cluster-frame-context/for-namespaced-resources.injectable";
import hostedClusterInjectable from "../../cluster-frame-context/hosted-cluster.injectable";
import { getDiForUnitTesting } from "../../getDiForUnitTesting";
import storesAndApisCanBeCreatedInjectable from "../../stores-apis-can-be-created.injectable";
import podStoreInjectable from "../workloads-pods/store.injectable";

import type { PodMetricsApi } from "@nibamot/kube-api";

import type { MockProxy } from "vitest-mock-extended";

import type { PodStore } from "../workloads-pods/store";

const createPodMetrics = (namespace: string, name: string) =>
  new PodMetrics({
    apiVersion: "metrics.k8s.io/v1beta1",
    kind: "PodMetrics",
    metadata: {
      name,
      resourceVersion: "foobar",
      uid: `${namespace}/${name}`,
      namespace,
      selfLink: `/apis/metrics.k8s.io/v1beta1/namespaces/${namespace}/pods/${name}`,
    },
    timestamp: "now",
    window: "30s",
    containers: [],
  });

describe("Pod Store metrics", () => {
  let podStore: PodStore;
  let podMetricsApi: MockProxy<PodMetricsApi>;
  let contextNamespaces: string[];
  let isLoadingAll: boolean;

  beforeEach(() => {
    const di = getDiForUnitTesting();

    podMetricsApi = mock<PodMetricsApi>();
    contextNamespaces = ["default"];
    isLoadingAll = false;

    di.override(directoryForUserDataInjectable, () => "/some-user-store-path");
    di.override(directoryForKubeConfigsInjectable, () => "/some-kube-configs");
    di.override(storesAndApisCanBeCreatedInjectable, () => true);

    di.override(
      hostedClusterInjectable,
      () =>
        new Cluster({
          contextName: "some-context-name",
          id: "some-cluster-id",
          kubeConfigPath: "/some-path-to-a-kubeconfig",
        }),
    );
    di.override(podMetricsApiInjectable, () => podMetricsApi);
    di.override(clusterFrameContextForNamespacedResourcesInjectable, () => ({
      allNamespaces: ["default", "team-a", "team-b"],
      get contextNamespaces() {
        return contextNamespaces;
      },
      hasSelectedAll: false,
      isLoadingAll: () => isLoadingAll,
      isGlobalWatchEnabled: () => true,
    }));

    podStore = di.inject(podStoreInjectable);
  });

  describe("loadKubeMetrics", () => {
    const forbidden = { kind: "Status", apiVersion: "v1", status: "Failure", reason: "Forbidden", code: 403 };
    let clusterError: unknown;

    beforeEach(() => {
      clusterError = undefined;
      podMetricsApi.list.mockImplementation(async ({ namespace } = {}) => {
        if (!namespace) {
          if (clusterError) {
            throw clusterError;
          }

          return [createPodMetrics("default", "foobar"), createPodMetrics("team-a", "foobar")];
        }

        if (namespace === "team-b") {
          throw forbidden;
        }

        return [createPodMetrics(namespace, "foobar")];
      });
    });

    const loadedIds = () => podStore.kubeMetrics.map((metrics) => metrics.getId());

    it("lists the pod metrics of the cluster in one request when it may, whatever namespaces are selected", async () => {
      contextNamespaces = ["default", "team-a"];

      await podStore.loadKubeMetrics();

      expect(podMetricsApi.list.mock.calls).toEqual([[{ namespace: undefined }]]);
      expect(loadedIds()).toEqual(["default/foobar", "team-a/foobar"]);
      expect(podStore.kubeMetricsRefreshSeconds).toBe(10);
    });

    describe("given the pod metrics of the cluster are forbidden", () => {
      beforeEach(() => {
        clusterError = forbidden;
      });

      it("lists them per selected namespace", async () => {
        contextNamespaces = ["team-a"];

        await podStore.loadKubeMetrics();

        expect(podMetricsApi.list.mock.calls).toEqual([[{ namespace: undefined }], [{ namespace: "team-a" }]]);
        expect(loadedIds()).toEqual(["team-a/foobar"]);
      });

      it("does not ask for the cluster again", async () => {
        contextNamespaces = ["team-a"];

        await podStore.loadKubeMetrics();
        podMetricsApi.list.mockClear();
        await podStore.loadKubeMetrics();

        expect(podMetricsApi.list.mock.calls).toEqual([[{ namespace: "team-a" }]]);
      });

      it("keeps the pod metrics of the namespaces that could be listed", async () => {
        contextNamespaces = ["default", "team-b"];

        await podStore.loadKubeMetrics();

        expect(loadedIds()).toEqual(["default/foobar"]);
      });

      it("keeps the previous pod metrics when no namespace could be listed", async () => {
        await podStore.loadKubeMetrics();
        contextNamespaces = ["team-b"];

        await podStore.loadKubeMetrics();

        expect(loadedIds()).toEqual(["default/foobar"]);
      });

      it("keeps the pod metrics of a namespace with more items than a call takes as arguments", async () => {
        // As in KubeObjectStore.loadItems: push(...items) throws a RangeError from a few hundred
        // thousand items under Vitest. One shared object keeps the list cheap to build.
        const count = 1_000_000;
        const big = new Array<PodMetrics>(count).fill(createPodMetrics("big", "foobar"));

        podMetricsApi.list.mockImplementation(async ({ namespace } = {}) => {
          if (!namespace) {
            throw forbidden;
          }

          return namespace === "big" ? big : [createPodMetrics(namespace, "foobar")];
        });
        contextNamespaces = ["big", "team-a"];

        await podStore.loadKubeMetrics();

        expect(podStore.kubeMetrics).toHaveLength(count + 1);
      });

      it("refreshes them at most one request a second", async () => {
        contextNamespaces = Array.from({ length: 25 }, (_, i) => `team-${i}`);

        expect(podStore.kubeMetricsRefreshSeconds).toBe(10);

        await podStore.loadKubeMetrics();

        expect(podStore.kubeMetricsRefreshSeconds).toBe(25);
      });

      it("keeps one request for the cluster when all namespaces are selected", async () => {
        contextNamespaces = ["default", "team-a", "team-b"];
        isLoadingAll = true;

        await podStore.loadKubeMetrics();

        expect(podMetricsApi.list.mock.calls).toEqual([[{ namespace: undefined }]]);
        expect(podStore.kubeMetricsRefreshSeconds).toBe(10);
      });
    });

    it("does not list per namespace when the cluster fails for another reason", async () => {
      clusterError = new Error("some-error");
      contextNamespaces = ["team-a"];

      await podStore.loadKubeMetrics();

      expect(podMetricsApi.list.mock.calls).toEqual([[{ namespace: undefined }]]);
      expect(podStore.kubeMetricsRefreshSeconds).toBe(10);
    });

    it("lists the pod metrics of the given namespace only", async () => {
      clusterError = forbidden;

      await podStore.loadKubeMetrics("team-a");

      expect(podMetricsApi.list.mock.calls).toEqual([[{ namespace: "team-a" }]]);
      expect(loadedIds()).toEqual(["team-a/foobar"]);
    });
  });
});
