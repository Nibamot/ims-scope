/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { findOptimalDefaultContainer, getAnnotatedDefaultContainerName } from "./default-container-helper";

const containers = [
  { name: "istio-proxy", image: "proxy" },
  { name: "app", image: "app" },
];

describe("default container helper", () => {
  it("reads the container the annotation names", () => {
    expect(getAnnotatedDefaultContainerName(["kubectl.kubernetes.io/default-container=app"])).toBe("app");
  });

  it("is undefined without the annotation, or when it is empty", () => {
    expect(getAnnotatedDefaultContainerName(["other=1"])).toBeUndefined();
    expect(getAnnotatedDefaultContainerName(["kubectl.kubernetes.io/default-container="])).toBeUndefined();
  });

  it("picks the annotated container, or the first one when it names none of them", () => {
    expect(findOptimalDefaultContainer(containers, ["kubectl.kubernetes.io/default-container=app"]).name).toBe("app");
    expect(findOptimalDefaultContainer(containers, ["kubectl.kubernetes.io/default-container=gone"]).name).toBe(
      "istio-proxy",
    );
    expect(findOptimalDefaultContainer(containers, []).name).toBe("istio-proxy");
  });
});
