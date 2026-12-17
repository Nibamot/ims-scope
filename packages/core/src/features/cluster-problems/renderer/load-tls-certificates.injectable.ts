/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { base64 } from "@nibamot/utilities";
import { getInjectable } from "@ogre-tools/injectable";
import { chunk } from "es-toolkit";
import clusterFrameContextForNamespacedResourcesInjectable from "../../../renderer/cluster-frame-context/for-namespaced-resources.injectable";
import apiKubeInjectable from "../../../renderer/k8s/api-kube.injectable";
import requestParseCertificatesInjectable from "../../secret-certificates/renderer/request-parse-certificates.injectable";

import type { TlsCertificate } from "../common/find-certificate-problems";

export interface TlsCertificates {
  certificates: TlsCertificate[];
  /** What could not be checked, and why. */
  notes: string[];
}

export type LoadTlsCertificates = () => Promise<TlsCertificates>;

interface TlsSecret {
  metadata: { name: string; namespace: string };
  data?: Partial<Record<string, string>>;
}

type SecretList =
  | { status: "ok"; secrets: TlsSecret[] }
  | { status: "forbidden" }
  | { status: "failed"; error: string };

const firstPemCertificate = /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/;
const requestsAtOnce = 20;

/** The served certificate, which comes first in `tls.crt`; the rest of the chain follows it. */
function servedCertificate(secret: TlsSecret): string | undefined {
  try {
    return firstPemCertificate.exec(base64.decode(secret.data?.["tls.crt"] ?? ""))?.[0];
  } catch {
    return undefined;
  }
}

async function mapInChunks<T, R>(items: T[], map: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];

  for (const part of chunk(items, requestsAtOnce)) {
    results.push(...(await Promise.all(part.map(map))));
  }

  return results;
}

/**
 * Reads the certificates of the TLS secrets in the selected namespaces. The API server filters on
 * the type, so no other secret is read, and of those only the certificate is kept. It uses the
 * plain response, so a user who may not list secrets gets a note rather than an error notification.
 */
const loadTlsCertificatesInjectable = getInjectable({
  id: "load-tls-certificates",
  instantiate: (di): LoadTlsCertificates => {
    const apiKube = di.inject(apiKubeInjectable);
    const context = di.inject(clusterFrameContextForNamespacedResourcesInjectable);
    const requestParseCertificates = di.inject(requestParseCertificatesInjectable);

    const listSecrets = async (path: string): Promise<SecretList> => {
      try {
        const response = await apiKube.getResponse(path, { query: { fieldSelector: "type=kubernetes.io/tls" } });

        if (response.status === 401 || response.status === 403) {
          return { status: "forbidden" };
        }

        if (!response.ok) {
          return { status: "failed", error: `HTTP ${response.status} ${response.statusText}`.trim() };
        }

        return { status: "ok", secrets: ((await response.json()) as { items?: TlsSecret[] }).items ?? [] };
      } catch (error) {
        return { status: "failed", error: String(error) };
      }
    };

    const listSelected = async () => {
      const namespaces = [...context.contextNamespaces];

      if (context.isLoadingAll(namespaces)) {
        const all = await listSecrets("/api/v1/secrets");

        if (all.status !== "forbidden") {
          return [all];
        }
      }

      return mapInChunks(namespaces, (namespace) => listSecrets(`/api/v1/namespaces/${namespace}/secrets`));
    };

    return async () => {
      const lists = await listSelected();
      const notes: string[] = [];
      const forbidden = lists.filter(({ status }) => status === "forbidden").length;
      const failed = lists.find((list) => list.status === "failed");

      if (forbidden > 0) {
        notes.push(
          forbidden === lists.length
            ? "TLS secrets: not visible with your permissions."
            : `TLS secrets: not visible with your permissions in ${forbidden} of the ${lists.length} namespaces.`,
        );
      }

      if (failed) {
        notes.push(`TLS secrets: could not be read (${failed.error}).`);
      }

      const served = lists
        .flatMap((list) => (list.status === "ok" ? list.secrets : []))
        .flatMap(({ metadata: { name, namespace }, ...secret }) => {
          const pem = servedCertificate({ metadata: { name, namespace }, ...secret });

          return pem ? [{ name, namespace, pem }] : [];
        });
      const unreadable: string[] = [];
      const certificates = await mapInChunks(served, async ({ name, namespace, pem }): Promise<TlsCertificate[]> => {
        const [certificate] = await requestParseCertificates(pem).then(
          (parsed) => parsed.certificates,
          () => [],
        );

        if (!certificate) {
          unreadable.push(`${namespace}/${name}`);

          return [];
        }

        return [{ name, namespace, selfLink: `/api/v1/namespaces/${namespace}/secrets/${name}`, certificate }];
      });

      if (unreadable.length > 0) {
        notes.push(`Certificates that could not be parsed: ${unreadable.sort().join(", ")}.`);
      }

      return { certificates: certificates.flat(), notes };
    };
  },
});

export default loadTlsCertificatesInjectable;
