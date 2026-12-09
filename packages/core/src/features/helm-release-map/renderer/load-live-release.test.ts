/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import apiManagerInjectable from "../../../common/k8s-api/api-manager/manager.injectable";
import { getDiForUnitTesting } from "../../../renderer/getDiForUnitTesting";
import apiKubeGetInjectable from "../../../renderer/k8s/api-kube-get.injectable";
import loadLiveReleaseInjectable, { ownedObjects } from "./load-live-release.injectable";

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

const database: MapResource = {
  kind: "Database",
  apiVersion: "example.com/v1",
  metadata: { name: "orders" },
};

const apis = [
  { kind: "Deployment", apiVersionWithGroup: "apps/v1", isNamespaced: true },
  { kind: "Database", apiVersionWithGroup: "example.com/v1", isNamespaced: true },
  { kind: "ClusterRole", apiVersionWithGroup: "rbac.authorization.k8s.io/v1", isNamespaced: false },
].map((api) => ({
  ...api,
  getUrl: ({ name, namespace }: { name: string; namespace?: string }) => `/${api.kind}/${namespace ?? "-"}/${name}`,
}));

const podsPath = "/api/v1/namespaces/shop/pods";
const replicaSetsPath = "/apis/apps/v1/namespaces/shop/replicasets";

describe("loading the live objects of a release", () => {
  let answers: Record<string, unknown>;
  let requests: { path: string; init?: RequestInit }[];
  let loadLiveRelease: LoadLiveRelease;

  beforeEach(() => {
    const di = getDiForUnitTesting();

    requests = [];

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
        (async (path: string, _params: unknown, init?: RequestInit) => {
          requests.push({ path, init });

          // The lists of what the release might own are empty unless a test fills them.
          if (
            !answers[path] &&
            path !== podsPath &&
            path !== replicaSetsPath &&
            /\/namespaces\/[^/]+\/[a-z]+$/.test(path)
          ) {
            return { items: [] };
          }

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

  it("adds what an object of the release owns, such as the StatefulSet and Service of an operator's custom resource", async () => {
    answers["/Database/shop/orders"] = {
      metadata: { name: "orders", namespace: "shop", uid: "database" },
      status: { currentState: "Running" },
    };
    answers["/apis/apps/v1/namespaces/shop/statefulsets"] = {
      items: [
        {
          metadata: {
            name: "orders",
            uid: "sts",
            ownerReferences: [{ uid: "database", kind: "Database" }],
          },
          spec: { selector: { matchLabels: { app: "orders" } } },
        },
        { metadata: { name: "unrelated", uid: "other" } },
      ],
    };
    answers["/api/v1/namespaces/shop/services"] = {
      items: [{ metadata: { name: "orders", uid: "svc", ownerReferences: [{ uid: "database" }] } }],
    };
    answers["/api/v1/namespaces/shop/configmaps"] = {
      items: [{ metadata: { name: "orders-config", uid: "cm", ownerReferences: [{ uid: "sts" }] } }],
    };

    const live = await loadLiveRelease([database], "shop");

    expect(live.resources.map(({ kind, metadata, createdBy }) => [kind, metadata.name, createdBy])).toEqual([
      ["Database", "orders", undefined],
      ["StatefulSet", "orders", "Database orders"],
      ["Service", "orders", "Database orders"],
      ["ConfigMap", "orders-config", "StatefulSet orders"],
    ]);
    expect(live.resources[1].metadata.namespace).toBe("shop");
    expect(requests.some(({ path }) => path === podsPath)).toBe(true);
    expect(requests.find(({ path }) => path === "/api/v1/namespaces/shop/secrets")?.init?.headers).toMatchObject({
      accept: expect.stringContaining("PartialObjectMetadataList"),
    });
  });

  it("does not look for owned objects when nothing of the release could be read", async () => {
    answers = {};

    await loadLiveRelease([deployment], "shop");

    expect(requests.map(({ path }) => path)).toEqual(["/Deployment/shop/web"]);
  });
});

describe("ownedObjects", () => {
  const object = (kind: string, uid: string, owner?: string): MapResource => ({
    kind,
    apiVersion: "v1",
    metadata: { name: uid, uid, ownerReferences: owner ? [{ uid: owner }] : undefined },
  });

  it("follows owners through any number of steps, and leaves out the Jobs of a CronJob", () => {
    const owned = ownedObjects(
      [object("CronJob", "cron")],
      [object("Secret", "s", "job-template"), object("Job", "run-1", "cron"), object("ConfigMap", "c", "cron")],
    );

    expect(owned.map(({ metadata, createdBy }) => [metadata.uid, createdBy])).toEqual([["c", "CronJob cron"]]);
  });

  it("finds a child listed before its owner", () => {
    const owned = ownedObjects(
      [object("Custom", "root")],
      [object("ConfigMap", "grandchild", "child"), object("StatefulSet", "child", "root")],
    );

    expect(owned.map(({ metadata }) => metadata.uid)).toEqual(["child", "grandchild"]);
  });
});
