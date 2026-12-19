/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { Deployment, StatefulSet } from "@nibamot/kube-object";
import { workloadSniffTarget } from "./workload-sniff-menu";

const metadata = (name: string) => ({
  name,
  namespace: "shop",
  uid: `${name}-uid`,
  resourceVersion: "1",
  selfLink: `/apis/apps/v1/namespaces/shop/x/${name}`,
});

const deployment = (selector: object, labels: Record<string, string>) =>
  new Deployment({
    apiVersion: "apps/v1",
    kind: "Deployment",
    metadata: metadata("web"),
    spec: { selector, template: { metadata: { labels }, spec: { containers: [] } } },
  } as any);

describe("workloadSniffTarget", () => {
  it("finds a StatefulSet's pods by its selector and owner", () => {
    const set = new StatefulSet({
      apiVersion: "apps/v1",
      kind: "StatefulSet",
      metadata: metadata("db"),
      spec: { selector: { matchLabels: { app: "db" } }, template: { spec: { containers: [] } } },
    } as any);

    expect(workloadSniffTarget(set)).toEqual({
      kind: "StatefulSet",
      name: "db",
      uid: "db-uid",
      selector: ["app=db"],
      ownsPods: true,
    });
  });

  it("finds a Deployment's pods by its selector alone, or its template's labels", () => {
    expect(workloadSniffTarget(deployment({ matchLabels: { app: "web" } }, {}))).toMatchObject({
      selector: ["app=web"],
      ownsPods: false,
    });
    expect(
      workloadSniffTarget(deployment({ matchExpressions: [{ key: "app", operator: "Exists" }] }, { app: "web" })),
    ).toMatchObject({ selector: ["app=web"] });
  });

  it("offers nothing without labels, which would select every pod of the namespace", () => {
    expect(workloadSniffTarget(deployment({ matchExpressions: [] }, {}))).toBeUndefined();
  });
});
