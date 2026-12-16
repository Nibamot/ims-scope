/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import directoryForTempInjectable from "../../common/app-paths/directory-for-temp/directory-for-temp.injectable";
import directoryForUserDataInjectable from "../../common/app-paths/directory-for-user-data/directory-for-user-data.injectable";
import createCanIInjectable from "../../common/cluster/create-can-i.injectable";
import createRequestNamespaceListPermissionsInjectable from "../../common/cluster/create-request-namespace-list-permissions.injectable";
import createListNamespacesInjectable from "../../common/cluster/list-namespaces.injectable";
import { ClusterMetadataKey } from "../../common/cluster-types";
import writeJsonSyncInjectable from "../../common/fs/write-json-sync.injectable";
import normalizedPlatformInjectable from "../../common/vars/normalized-platform.injectable";
import addClusterInjectable from "../../features/cluster/storage/common/add.injectable";
import clusterVersionDetectorInjectable from "../cluster-detectors/cluster-version-detector.injectable";
import { getDiForUnitTesting } from "../getDiForUnitTesting";
import kubeconfigManagerInjectable from "../kubeconfig-manager/kubeconfig-manager.injectable";
import kubectlBinaryNameInjectable from "../kubectl/binary-name.injectable";
import kubectlDownloadingNormalizedArchInjectable from "../kubectl/normalized-arch.injectable";
import broadcastConnectionUpdateInjectable from "./broadcast-connection-update.injectable";
import clusterConnectionInjectable from "./cluster-connection.injectable";
import kubeAuthProxyServerInjectable from "./kube-auth-proxy-server.injectable";
import prometheusHandlerInjectable from "./prometheus-handler/prometheus-handler.injectable";
import requestApiResourcesInjectable from "./request-api-resources.injectable";

import type { Cluster } from "../../common/cluster/cluster";
import type { KubeApiResource } from "../../common/rbac";
import type { KubeconfigManager } from "../kubeconfig-manager/kubeconfig-manager";
import type { ClusterConnection } from "./cluster-connection.injectable";

const resource = (apiName: string, kind: string): KubeApiResource => ({
  apiName,
  kind,
  group: "",
  namespaced: true,
});

describe("the resources a cluster connection shows", () => {
  let reviewedNamespaces: string[];
  let canList: (namespace: string, apiName: string) => boolean;
  let cluster: Cluster;
  let clusterConnection: ClusterConnection;

  beforeEach(() => {
    const di = getDiForUnitTesting();

    reviewedNamespaces = [];
    canList = () => true;

    di.override(directoryForUserDataInjectable, () => "some-directory-for-user-data");
    di.override(directoryForTempInjectable, () => "some-directory-for-temp");
    di.override(kubectlBinaryNameInjectable, () => "kubectl");
    di.override(kubectlDownloadingNormalizedArchInjectable, () => "amd64");
    di.override(normalizedPlatformInjectable, () => "darwin");
    di.override(broadcastConnectionUpdateInjectable, () => vi.fn());
    di.override(createCanIInjectable, () => () => () => Promise.resolve(true));
    di.override(createListNamespacesInjectable, () => () => () => Promise.resolve(["a", "b", "c"]));
    di.override(createRequestNamespaceListPermissionsInjectable, () => () => async (namespace) => {
      reviewedNamespaces.push(namespace);

      return ({ apiName }) => canList(namespace, apiName);
    });
    di.override(requestApiResourcesInjectable, () => async () => ({
      callWasSuccessful: true,
      response: [resource("pods", "Pod"), resource("secrets", "Secret")],
    }));
    di.override(prometheusHandlerInjectable, () => ({
      getPrometheusDetails: vi.fn(),
      setupPrometheus: vi.fn(),
    }));
    di.override(kubeAuthProxyServerInjectable, () => ({
      getApiTarget: vi.fn().mockResolvedValue({}),
      ensureAuthProxyUrl: vi.fn().mockResolvedValue("https://127.0.0.1:9999/test"),
      restart: vi.fn().mockResolvedValue(undefined),
      ensureRunning: vi.fn().mockResolvedValue(undefined),
      stop: vi.fn(),
    }));
    di.override(clusterVersionDetectorInjectable, () => ({
      key: ClusterMetadataKey.VERSION,
      detect: vi.fn().mockResolvedValue({ value: "v1.28.0", accuracy: 100 }),
    }));
    di.override(
      kubeconfigManagerInjectable,
      () =>
        ({
          ensurePath: async () => "/some-proxy-kubeconfig-file",
        }) as Partial<KubeconfigManager> as KubeconfigManager,
    );

    const writeJsonSync = di.inject(writeJsonSyncInjectable);
    const kubeconfig = {
      apiVersion: "v1",
      kind: "Config",
      clusters: [{ name: "test-cluster", cluster: { server: "https://192.168.1.1:6443" } }],
      contexts: [{ context: { cluster: "test-cluster", user: "test-user" }, name: "test-cluster" }],
      users: [{ name: "test-user", user: {} }],
      "current-context": "test-cluster",
    };

    writeJsonSync("/test-kubeconfig.yml", kubeconfig);
    writeJsonSync("/some-proxy-kubeconfig-file", kubeconfig);

    cluster = di.inject(addClusterInjectable)({
      id: "test-cluster-id",
      contextName: "test-cluster",
      kubeConfigPath: "/test-kubeconfig.yml",
    });
    clusterConnection = di.inject(clusterConnectionInjectable, cluster);
  });

  it("reviews only the first namespace when it allows every resource", async () => {
    await clusterConnection.refreshAccessibilityAndMetadata();

    expect(reviewedNamespaces).toEqual(["a"]);
    expect([...cluster.resourcesToShow].sort()).toEqual(["pods", "secrets"]);
  });

  it("reviews every namespace, each once, when the first does not allow every resource", async () => {
    canList = (namespace, apiName) => (apiName === "pods" ? namespace === "a" : namespace === "c");

    await clusterConnection.refreshAccessibilityAndMetadata();

    expect(reviewedNamespaces).toEqual(["a", "b", "c"]);
    expect([...cluster.resourcesToShow].sort()).toEqual(["pods", "secrets"]);
  });

  it("leaves out a resource that no namespace allows", async () => {
    canList = (_namespace, apiName) => apiName === "pods";

    await clusterConnection.refreshAccessibilityAndMetadata();

    expect([...cluster.resourcesToShow]).toEqual(["pods"]);
  });
});
