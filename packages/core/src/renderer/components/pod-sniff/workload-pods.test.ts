/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { Pod } from "@nibamot/kube-object";
import { capturablePods } from "./workload-pods";

const pod = (name: string, { phase = "Running", owner = "set-uid", os = "linux", deleting = false } = {}) =>
  new Pod({
    apiVersion: "v1",
    kind: "Pod",
    metadata: {
      name,
      namespace: "shop",
      uid: `${name}-uid`,
      resourceVersion: "1",
      selfLink: `/api/v1/namespaces/shop/pods/${name}`,
      ownerReferences: [{ uid: owner, apiVersion: "apps/v1", kind: "StatefulSet", name: "set" }],
      ...(deleting ? { deletionTimestamp: "2026-12-19T10:00:00Z" } : {}),
    },
    spec: { containers: [], nodeSelector: { "kubernetes.io/os": os } },
    status: { phase },
  } as any);

describe("capturablePods", () => {
  const pods = [
    pod("set-2"),
    pod("set-0"),
    pod("set-1", { phase: "Pending" }),
    pod("set-3", { deleting: true }),
    pod("set-4", { os: "windows" }),
    pod("other-0", { owner: "other-uid" }),
  ];

  it("keeps the workload's running Linux pods, in name order", () => {
    expect(capturablePods(pods, { uid: "set-uid", ownsPods: true })).toEqual(["set-0", "set-2"]);
  });

  it("takes every pod the selector found when the workload does not own them directly", () => {
    expect(capturablePods(pods, { uid: "deployment-uid", ownsPods: false })).toEqual(["other-0", "set-0", "set-2"]);
  });
});
