/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { Ingress } from "./ingress";

import type { IngressSpec } from "./ingress";

function ingress(spec: Partial<IngressSpec>, annotations?: Record<string, string>) {
  return new Ingress({
    apiVersion: "networking.k8s.io/v1",
    kind: "Ingress",
    metadata: {
      name: "web",
      namespace: "default",
      resourceVersion: "1",
      uid: "web",
      selfLink: "/apis/networking.k8s.io/v1/namespaces/default/ingresses/web",
      annotations,
    },
    spec: { tls: [], ...spec },
  });
}

describe("Ingress.getIngressClassName", () => {
  it("reads spec.ingressClassName", () => {
    expect(ingress({ ingressClassName: "nginx" }).getIngressClassName()).toBe("nginx");
  });

  it("prefers spec.ingressClassName to the annotation", () => {
    expect(
      ingress({ ingressClassName: "nginx" }, { "kubernetes.io/ingress.class": "traefik" }).getIngressClassName(),
    ).toBe("nginx");
  });

  it("falls back to the kubernetes.io/ingress.class annotation", () => {
    expect(ingress({}, { "kubernetes.io/ingress.class": "traefik" }).getIngressClassName()).toBe("traefik");
  });

  it("is undefined when neither is set", () => {
    expect(ingress({}).getIngressClassName()).toBeUndefined();
  });
});
