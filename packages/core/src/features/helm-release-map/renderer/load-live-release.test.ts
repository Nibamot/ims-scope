/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import apiManagerInjectable from "../../../common/k8s-api/api-manager/manager.injectable";
import { getDiForUnitTesting } from "../../../renderer/getDiForUnitTesting";
import apiKubeGetInjectable from "../../../renderer/k8s/api-kube-get.injectable";
import loadLiveReleaseInjectable from "./load-live-release.injectable";

import type { ApiManager } from "../../../common/k8s-api/api-manager";
import type { ApiKubeGet } from "../../../renderer/k8s/api-kube-get.injectable";
import type { MapResource } from "../common/resource-graph";
import type { LoadLiveRelease } from "./load-live-release.injectable";

const selector = { matchLabels: { app: "web" } };
const deployment: MapResource = {
  kind: "Deployment",
  apiVersion: "apps/v1",
  metadata: { name: "web" },
  spec: { selector },
};
const clusterRole: MapResource = {
  kind: "ClusterRole",
  apiVersion: "rbac.authorization.k8s.io/v1",
  metadata: { name: "reader" },
};

const apis = [
  { kind: "Deployment", apiVersionWithGroup: "apps/v1", isNamespaced: true },
  { kind: "ClusterRole", apiVersionWithGroup: "rbac.authorization.k8s.io/v1", isNamespaced: false },
].map((api) => ({
  ...api,
  getUrl: ({ name, namespace }: { name: string; namespace?: string }) => `/${api.kind}/${namespace ?? "-"}/${name}`,
}));

const podsPath = "/api/v1/namespaces/shop/pods";
const replicaSetsPath = "/apis/apps/v1/namespaces/shop/replicasets";

describe("loading the live objects of a release", () => {
  let answers: Record<string, unknown>;
  let loadLiveRelease: LoadLiveRelease;

  beforeEach(() => {
    const di = getDiForUnitTesting();

    answers = {
      "/Deployment/shop/web": {
        metadata: { name: "web", namespace: "shop", uid: "deploy" },
        spec: { selector },
        status: { readyReplicas: 1 },
      },
      "/ClusterRole/-/reader": { metadata: { name: "reader", uid: "role" } },
      [replicaSetsPath]: { items: [{ metadata: { name: "web-1", uid: "rs", ownerReferences: [{ uid: "deploy" }] } }] },
      [podsPath]: { items: [{ metadata: { name: "web-1-a", namespace: "shop", ownerReferences: [{ uid: "rs" }] } }] },
    };
    di.override(apiManagerInjectable, () => ({ getApi: (match: any) => apis.find(match) }) as unknown as ApiManager);
    di.override(
      apiKubeGetInjectable,
      () =>
        (async (path: string) => {
          // The way a GET that is refused is thrown.
          if (!answers[path]) throw { kind: "Status", code: 403, message: "forbidden" };

          return answers[path];
        }) as unknown as ApiKubeGet,
    );
    loadLiveRelease = di.inject(loadLiveReleaseInjectable);
  });

  it("reads each object in its scope, and the pods of the workloads", async () => {
    const live = await loadLiveRelease([deployment, clusterRole], "shop");

    expect(live.failures).toEqual([]);
    expect(live.resources.map(({ kind, metadata }) => [kind, metadata.uid])).toEqual([
      ["Deployment", "deploy"],
      ["ClusterRole", "role"],
    ]);
    expect(live.podsByWorkload.get("Deployment/shop/web")?.map((pod) => pod.metadata.name)).toEqual(["web-1-a"]);
  });

  it("falls back to the manifest for an object it may not read, and reports it", async () => {
    delete answers["/Deployment/shop/web"];

    const live = await loadLiveRelease([deployment, clusterRole], "shop");

    expect(live.failures).toEqual(["Deployment web: forbidden"]);
    expect(live.resources[0]).toEqual({ ...deployment, metadata: { name: "web", namespace: "shop" } });
    expect(live.resources[1].metadata.uid).toBe("role");
  });

  it("reports pods and replica sets it may not list", async () => {
    delete answers[podsPath];
    delete answers[replicaSetsPath];

    const live = await loadLiveRelease([deployment], "shop");

    expect(live.failures).toEqual(["Pods of Deployment web: forbidden", "ReplicaSets of Deployment web: forbidden"]);
    expect(live.resources[0].status).toEqual({ readyReplicas: 1 });
  });
});
