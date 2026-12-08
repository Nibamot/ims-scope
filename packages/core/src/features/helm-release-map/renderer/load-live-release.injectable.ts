/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { getInjectable } from "@ogre-tools/injectable";
import apiManagerInjectable from "../../../common/k8s-api/api-manager/manager.injectable";
import { getErrorMessage } from "../../../common/utils/get-error-message";
import apiKubeGetInjectable from "../../../renderer/k8s/api-kube-get.injectable";
import { nodeId, podOwningKinds, podsOwnedBy } from "../common/resource-graph";

import type { MapResource } from "../common/resource-graph";

export interface LiveRelease {
  /** The objects of the release as they are in the cluster, or as in the manifest where they could not be read. */
  resources: MapResource[];
  /** The live pods of each workload, keyed by the workload's node id. */
  podsByWorkload: Map<string, MapResource[]>;
  /** What could not be read from the cluster, and why, such as for lack of permission. */
  failures: string[];
}

/**
 * Reads the objects of a release's manifest from the cluster, since a manifest leaves out the namespace
 * Helm installs into, and has no uid or status, and then the pods of its workloads.
 */
export type LoadLiveRelease = (manifests: MapResource[], releaseNamespace: string) => Promise<LiveRelease>;

/** A refused (403) GET is thrown as the bare Kubernetes `Status`, not as an error. */
const reasonOf = (error: unknown) => {
  const message = (error as { message?: unknown } | undefined)?.message;

  return typeof message === "string" ? message : getErrorMessage(error);
};

const loadLiveReleaseInjectable = getInjectable({
  id: "helm-release-map-load-live-release",

  instantiate: (di): LoadLiveRelease => {
    const apiKubeGet = di.inject(apiKubeGetInjectable);
    const apiManager = di.inject(apiManagerInjectable);

    /** The answer at `path`, or `undefined` with the reason added to `failures`, so one refusal leaves the rest. */
    const getOrReport = async <T>(
      what: string,
      failures: string[],
      path: string,
      query?: Record<string, string>,
    ): Promise<T | undefined> => {
      try {
        return (await apiKubeGet(path, query ? { query } : undefined)) as unknown as T;
      } catch (error) {
        failures.push(`${what}: ${reasonOf(error)}`);

        return undefined;
      }
    };

    const readLive = async (
      manifest: MapResource,
      releaseNamespace: string,
      failures: string[],
    ): Promise<MapResource> => {
      const api = apiManager.getApi(
        (candidate) => candidate.kind === manifest.kind && candidate.apiVersionWithGroup === manifest.apiVersion,
      );
      const namespace = api
        ? api.isNamespaced
          ? (manifest.metadata.namespace ?? releaseNamespace)
          : undefined
        : (manifest.metadata.namespace ?? releaseNamespace);
      const placed = { ...manifest, metadata: { ...manifest.metadata, namespace } };

      if (!api) return placed;

      const live = await getOrReport<MapResource>(
        `${manifest.kind} ${manifest.metadata.name}`,
        failures,
        api.getUrl({ name: manifest.metadata.name, namespace }),
      );

      return live?.metadata ? { ...live, kind: manifest.kind, apiVersion: manifest.apiVersion } : placed;
    };

    /** The objects at `path` that carry the labels of `selector`; owners are checked afterwards. */
    const list = async (what: string, failures: string[], path: string, selector: Record<string, string>) => {
      const labelSelector = Object.entries(selector)
        .map(([key, value]) => `${key}=${value}`)
        .join(",");
      const result = await getOrReport<{ items?: MapResource[] }>(what, failures, path, { labelSelector });

      return result?.items ?? [];
    };

    return async (manifests, releaseNamespace) => {
      const failures: string[] = [];
      const resources = await Promise.all(manifests.map((manifest) => readLive(manifest, releaseNamespace, failures)));
      const workloads = resources.filter(
        (resource) =>
          podOwningKinds.includes(resource.kind) &&
          resource.metadata.uid &&
          resource.metadata.namespace &&
          Object.keys(resource.spec?.selector?.matchLabels ?? {}).length > 0,
      );

      const entries = await Promise.all(
        workloads.map(async (workload) => {
          const namespace = encodeURIComponent(workload.metadata.namespace ?? "");
          const selector: Record<string, string> = workload.spec.selector.matchLabels;
          const owner = `${workload.kind} ${workload.metadata.name}`;
          const [pods, replicaSets] = await Promise.all([
            list(`Pods of ${owner}`, failures, `/api/v1/namespaces/${namespace}/pods`, selector),
            workload.kind === "Deployment"
              ? list(`ReplicaSets of ${owner}`, failures, `/apis/apps/v1/namespaces/${namespace}/replicasets`, selector)
              : Promise.resolve([]),
          ]);
          const id = nodeId(workload.kind, workload.metadata.namespace, workload.metadata.name);

          return [id, podsOwnedBy(workload, pods, replicaSets)] as const;
        }),
      );

      return { resources, podsByWorkload: new Map(entries), failures: failures.sort() };
    };
  },
});

export default loadLiveReleaseInjectable;
