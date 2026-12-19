/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { Pod } from "@nibamot/kube-object";
import { workloadOfPod } from "./endpoint-names.injectable";

const pod = (owner?: { kind: string; name: string }, labels: Record<string, string> = {}) =>
  new Pod({
    apiVersion: "v1",
    kind: "Pod",
    metadata: {
      name: "p",
      namespace: "shop",
      uid: "p-uid",
      resourceVersion: "1",
      selfLink: "/api/v1/namespaces/shop/pods/p",
      labels,
      ownerReferences: owner ? [{ ...owner, uid: "o", apiVersion: "apps/v1", controller: true }] : [],
    },
  } as any);

describe("workloadOfPod", () => {
  it("names a Deployment's pod by the Deployment, not its ReplicaSet", () => {
    expect(
      workloadOfPod(pod({ kind: "ReplicaSet", name: "web-7d9f8c6b5" }, { "pod-template-hash": "7d9f8c6b5" })),
    ).toEqual({ kind: "Deployment", name: "web" });
  });

  it("keeps a ReplicaSet of its own, and any other owner, as it is", () => {
    expect(workloadOfPod(pod({ kind: "ReplicaSet", name: "standalone" }))).toEqual({
      kind: "ReplicaSet",
      name: "standalone",
    });
    expect(workloadOfPod(pod({ kind: "StatefulSet", name: "db" }))).toEqual({ kind: "StatefulSet", name: "db" });
  });

  it("has none for a pod nothing owns", () => {
    expect(workloadOfPod(pod())).toBeUndefined();
  });
});
