/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { describe, expect, it } from "vitest";
import { getDiForUnitTesting } from "../../../renderer/getDiForUnitTesting";
import apiKubeInjectable from "../../../renderer/k8s/api-kube.injectable";
import loadClusterComponentsInjectable from "./load-cluster-components.injectable";

import type { KubeJsonApi } from "@nibamot/kube-api";

type Responses = Record<string, { status: number; body: unknown }>;

const json = (body: unknown) => ({ status: 200, body });

const loadWith = async (responses: Responses) => {
  const di = getDiForUnitTesting();
  const requested: string[] = [];

  di.override(
    apiKubeInjectable,
    () =>
      ({
        getResponse: async (path: string, params?: { query?: Record<string, string> }) => {
          const url = params?.query ? `${path}?${Object.keys(params.query).join("&")}` : path;

          requested.push(url);
          const response = responses[url] ?? { status: 404, body: "not found" };
          const body = typeof response.body === "string" ? response.body : JSON.stringify(response.body);

          return new Response(body, { status: response.status });
        },
      }) as unknown as KubeJsonApi,
  );

  return { components: await di.inject(loadClusterComponentsInjectable)(), requested };
};

const kubeSystemPod = {
  metadata: {
    name: "kube-apiserver-cp",
    namespace: "kube-system",
    uid: "uid-1",
    labels: { component: "kube-apiserver" },
  },
  spec: { containers: [{ name: "kube-apiserver" }] },
  status: { phase: "Running" },
};

describe("loadClusterComponents", () => {
  it("reads kube-system, the readiness checks, the certificate requests and the version", async () => {
    const { components } = await loadWith({
      "/api/v1/namespaces/kube-system/pods": json({ items: [kubeSystemPod] }),
      "/apis/apps/v1/namespaces/kube-system/deployments": json({
        items: [{ metadata: { name: "coredns", namespace: "kube-system" } }],
      }),
      "/apis/apps/v1/namespaces/kube-system/daemonsets": json({ items: [] }),
      "/api/v1/namespaces/kube-system/events": json({ items: [] }),
      "/readyz?verbose": { status: 500, body: "[-]etcd failed: reason withheld\nreadyz check failed" },
      "/apis/certificates.k8s.io/v1/certificatesigningrequests": json({ items: [] }),
      "/version": json({ gitVersion: "v1.31.2" }),
    });

    expect(components.apiServerVersion).toBe("v1.31.2");
    expect(components.readyz).toEqual({
      status: "ok",
      value: { httpStatus: 500, body: "[-]etcd failed: reason withheld\nreadyz check failed" },
    });
    expect(components.certificateRequests).toEqual({ status: "ok", value: [] });

    if (components.kubeSystem.status !== "ok") {
      throw new Error(`kube-system was not read: ${components.kubeSystem.status}`);
    }

    const [pod] = components.kubeSystem.value.pods;

    expect(pod.getName()).toBe("kube-apiserver-cp");
    expect(pod.selfLink).toBe("/api/v1/namespaces/kube-system/pods/kube-apiserver-cp");
    expect(components.kubeSystem.value.deployments[0]).toMatchObject({
      kind: "Deployment",
      selfLink: "/apis/apps/v1/namespaces/kube-system/deployments/coredns",
    });
  });

  it("marks what the user may not read as forbidden rather than failing", async () => {
    const forbidden = { status: 403, body: { kind: "Status", reason: "Forbidden" } };
    const { components } = await loadWith({
      "/api/v1/namespaces/kube-system/pods": forbidden,
      "/apis/apps/v1/namespaces/kube-system/deployments": forbidden,
      "/apis/apps/v1/namespaces/kube-system/daemonsets": forbidden,
      "/api/v1/namespaces/kube-system/events": forbidden,
      "/readyz?verbose": forbidden,
      "/apis/certificates.k8s.io/v1/certificatesigningrequests": forbidden,
      "/version": json({ gitVersion: "v1.31.2" }),
    });

    expect(components.kubeSystem).toEqual({ status: "forbidden" });
    expect(components.readyz).toEqual({ status: "forbidden" });
    expect(components.certificateRequests).toEqual({ status: "forbidden" });
  });

  it("reports other failures with their status", async () => {
    const { components } = await loadWith({});

    expect(components.kubeSystem).toMatchObject({ status: "failed", error: expect.stringContaining("404") });
    expect(components.apiServerVersion).toBeUndefined();
  });
});
