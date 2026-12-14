/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { Pod } from "@nibamot/kube-object";
import { getInjectable } from "@ogre-tools/injectable";
import apiKubeInjectable from "../../../renderer/k8s/api-kube.injectable";
import { componentsNamespace } from "../common/problem";

import type { DiagnosisEventSource } from "../../pod-diagnosis/common/diagnose-pod";
import type { CertificateRequestShape } from "../common/find-component-problems";
import type { DaemonSetShape, DeploymentShape } from "../common/find-workload-problems";

/** Whether the user may read something, and what it holds when they may. */
export type Readable<T> = { status: "ok"; value: T } | { status: "forbidden" } | { status: "failed"; error: string };

export type ComponentEvent = DiagnosisEventSource & { involvedObject: { uid?: string; fieldPath?: string } };

export interface KubeSystemObjects {
  pods: Pod[];
  deployments: DeploymentShape[];
  daemonSets: DaemonSetShape[];
  events: ComponentEvent[];
}

export interface ClusterComponents {
  kubeSystem: Readable<KubeSystemObjects>;
  readyz: Readable<{ httpStatus: number; body: string }>;
  certificateRequests: Readable<CertificateRequestShape[]>;
  /** The `gitVersion` of the API server, such as "v1.31.2". */
  apiServerVersion?: string;
}

export type LoadClusterComponents = () => Promise<ClusterComponents>;

interface ListItem {
  metadata: { name: string; namespace?: string };
  [field: string]: unknown;
}

const forbidden = (status: number) => status === 401 || status === 403;

/**
 * Reads what runs the cluster straight from the API, independent of the namespaces selected in
 * the UI and of the stores. It uses the plain response, so a user without access to
 * `kube-system`, `/readyz` or the certificate requests gets "not visible" rather than an error
 * notification on every refresh.
 */
const loadClusterComponentsInjectable = getInjectable({
  id: "load-cluster-components",
  instantiate: (di): LoadClusterComponents => {
    const apiKube = di.inject(apiKubeInjectable);

    const getJson = async <T>(path: string): Promise<Readable<T>> => {
      try {
        const response = await apiKube.getResponse(path);

        if (forbidden(response.status)) {
          return { status: "forbidden" };
        }

        if (!response.ok) {
          return { status: "failed", error: `HTTP ${response.status} ${response.statusText}`.trim() };
        }

        return { status: "ok", value: (await response.json()) as T };
      } catch (error) {
        return { status: "failed", error: String(error) };
      }
    };

    const list = async (path: string) => {
      const result = await getJson<{ items?: ListItem[] }>(path);

      return result.status === "ok" ? { status: "ok" as const, value: result.value.items ?? [] } : result;
    };

    const withLink =
      <T>(kind: string, base: string) =>
      (item: ListItem) =>
        ({ ...item, kind, selfLink: `${base}/${item.metadata.name}` }) as unknown as T;

    const loadKubeSystem = async (): Promise<Readable<KubeSystemObjects>> => {
      const core = `/api/v1/namespaces/${componentsNamespace}`;
      const apps = `/apis/apps/v1/namespaces/${componentsNamespace}`;
      const [pods, deployments, daemonSets, events] = await Promise.all([
        list(`${core}/pods`),
        list(`${apps}/deployments`),
        list(`${apps}/daemonsets`),
        list(`${core}/events`),
      ]);

      // Without the pods there is nothing to diagnose; the rest only adds to them
      if (pods.status !== "ok") {
        return pods;
      }

      const itemsOf = (result: Readable<ListItem[]>) => (result.status === "ok" ? result.value : []);

      return {
        status: "ok",
        value: {
          pods: pods.value.map(
            (item) =>
              new Pod({
                ...item,
                kind: "Pod",
                apiVersion: "v1",
                metadata: { ...item.metadata, selfLink: `${core}/pods/${item.metadata.name}` },
              } as unknown as ConstructorParameters<typeof Pod>[0]),
          ),
          deployments: itemsOf(deployments).map(withLink<DeploymentShape>("Deployment", `${apps}/deployments`)),
          daemonSets: itemsOf(daemonSets).map(withLink<DaemonSetShape>("DaemonSet", `${apps}/daemonsets`)),
          events: itemsOf(events) as unknown as ComponentEvent[],
        },
      };
    };

    const loadReadyz = async (): Promise<ClusterComponents["readyz"]> => {
      try {
        const response = await apiKube.getResponse("/readyz", { query: { verbose: "" } });

        return forbidden(response.status)
          ? { status: "forbidden" }
          : { status: "ok", value: { httpStatus: response.status, body: await response.text() } };
      } catch (error) {
        return { status: "failed", error: String(error) };
      }
    };

    return async () => {
      const [kubeSystem, readyz, certificateRequests, version] = await Promise.all([
        loadKubeSystem(),
        loadReadyz(),
        list("/apis/certificates.k8s.io/v1/certificatesigningrequests"),
        getJson<{ gitVersion?: string }>("/version"),
      ]);

      return {
        kubeSystem,
        readyz,
        certificateRequests: certificateRequests as Readable<CertificateRequestShape[]>,
        apiServerVersion: version.status === "ok" ? version.value.gitVersion : undefined,
      };
    };
  },
});

export default loadClusterComponentsInjectable;
