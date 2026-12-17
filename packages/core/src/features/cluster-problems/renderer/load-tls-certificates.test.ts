/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { base64 } from "@nibamot/utilities";
import { describe, expect, it, vi } from "vitest";
import clusterFrameContextForNamespacedResourcesInjectable from "../../../renderer/cluster-frame-context/for-namespaced-resources.injectable";
import { getDiForUnitTesting } from "../../../renderer/getDiForUnitTesting";
import apiKubeInjectable from "../../../renderer/k8s/api-kube.injectable";
import requestParseCertificatesInjectable from "../../secret-certificates/renderer/request-parse-certificates.injectable";
import loadTlsCertificatesInjectable from "./load-tls-certificates.injectable";

import type { KubeJsonApi } from "@nibamot/kube-api";

import type { ClusterContext } from "../../../renderer/cluster-frame-context/cluster-frame-context";

const pem = (content: string) => `-----BEGIN CERTIFICATE-----\n${content}\n-----END CERTIFICATE-----`;

const secret = (namespace: string, name: string, crt: string) => ({
  metadata: { namespace, name },
  data: { "tls.crt": base64.encode(crt), "tls.key": base64.encode("the private key") },
});

const loadWith = async (responses: Record<string, unknown>, selectedAll: boolean) => {
  const di = getDiForUnitTesting();
  const requested: string[] = [];
  const parse = vi.fn(async (bundle: string) => ({
    certificates: bundle.includes("broken") ? [] : [{ subject: bundle } as never],
    failures: [],
  }));

  di.override(requestParseCertificatesInjectable, () => parse);
  di.override(
    clusterFrameContextForNamespacedResourcesInjectable,
    () => ({ contextNamespaces: ["a", "b"], isLoadingAll: () => selectedAll }) as unknown as ClusterContext,
  );
  di.override(
    apiKubeInjectable,
    () =>
      ({
        getResponse: async (path: string, { query }: { query: { fieldSelector: string } }) => {
          requested.push(`${path}?${query.fieldSelector}`);
          const response = responses[path] ?? 403;

          return typeof response === "number"
            ? new Response("", { status: response })
            : new Response(JSON.stringify({ items: response }));
        },
      }) as unknown as KubeJsonApi,
  );

  return { ...(await di.inject(loadTlsCertificatesInjectable)()), requested, parse };
};

describe("loadTlsCertificates", () => {
  it("reads only TLS secrets, and passes on only the served certificate", async () => {
    const { certificates, notes, requested, parse } = await loadWith(
      { "/api/v1/secrets": [secret("a", "web", `${pem("leaf")}\n${pem("intermediate")}`)] },
      true,
    );

    expect(requested).toEqual(["/api/v1/secrets?type=kubernetes.io/tls"]);
    expect(parse.mock.calls).toEqual([[pem("leaf")]]);
    expect(certificates).toEqual([
      {
        name: "web",
        namespace: "a",
        selfLink: "/api/v1/namespaces/a/secrets/web",
        certificate: { subject: pem("leaf") },
      },
    ]);
    expect(notes).toEqual([]);
  });

  it("asks per namespace when it may not list all, and says where it may not look", async () => {
    const { certificates, notes } = await loadWith(
      { "/api/v1/namespaces/a/secrets": [secret("a", "web", pem("leaf"))] },
      true,
    );

    expect(certificates).toHaveLength(1);
    expect(notes).toEqual(["TLS secrets: not visible with your permissions in 1 of the 2 namespaces."]);
  });

  it("says so when no secrets are visible, or when reading fails", async () => {
    expect((await loadWith({}, false)).notes).toEqual(["TLS secrets: not visible with your permissions."]);
    expect((await loadWith({ "/api/v1/secrets": 500 }, true)).notes).toEqual([
      "TLS secrets: could not be read (HTTP 500).",
    ]);
  });

  it("names a certificate that does not parse, and skips a secret without one", async () => {
    const { certificates, notes } = await loadWith(
      { "/api/v1/secrets": [secret("a", "bad", pem("broken")), secret("a", "empty", "")] },
      true,
    );

    expect(certificates).toEqual([]);
    expect(notes).toEqual(["Certificates that could not be parsed: a/bad."]);
  });
});
