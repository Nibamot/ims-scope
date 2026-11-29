/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { KubeObject } from "@nibamot/kube-object";
import { getLastAppliedConfigurationYaml } from "./kube-object-meta";

function object(annotations?: Record<string, string>) {
  return new KubeObject({
    apiVersion: "v1",
    kind: "ConfigMap",
    metadata: {
      name: "settings",
      namespace: "default",
      resourceVersion: "1",
      uid: "settings",
      selfLink: "/api/v1/namespaces/default/configmaps/settings",
      annotations,
    },
  });
}

describe("getLastAppliedConfigurationYaml", () => {
  it("turns the JSON of the annotation into YAML", () => {
    const applied = { apiVersion: "v1", kind: "ConfigMap", data: { mode: "fast" } };

    expect(
      getLastAppliedConfigurationYaml(
        object({ "kubectl.kubernetes.io/last-applied-configuration": JSON.stringify(applied) }),
      ),
    ).toBe("apiVersion: v1\ndata:\n  mode: fast\nkind: ConfigMap\n");
  });

  it("is undefined without the annotation", () => {
    expect(getLastAppliedConfigurationYaml(object())).toBeUndefined();
  });

  it("is undefined when the annotation is not JSON", () => {
    expect(
      getLastAppliedConfigurationYaml(object({ "kubectl.kubernetes.io/last-applied-configuration": "{not json" })),
    ).toBeUndefined();
  });
});
