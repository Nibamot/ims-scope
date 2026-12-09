/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { getInjectable } from "@ogre-tools/injectable";
import apiManagerInjectable from "../../../common/k8s-api/api-manager/manager.injectable";
import { getErrorMessage } from "../../../common/utils/get-error-message";
import apiKubeGetInjectable from "../../../renderer/k8s/api-kube-get.injectable";
import { nodeId, podOwningKinds, podsOwnedBy } from "../common/resource-graph";

import type { ApiKubeGet } from "../../../renderer/k8s/api-kube-get.injectable";
import type { MapResource } from "../common/resource-graph";

export interface LiveRelease {
  /**
   * The objects of the release as they are in the cluster, or as in the manifest where they could not be read,
   * followed by those they own (see {@link MapResource.createdBy}).
   */
  resources: MapResource[];
  /** The live pods of each workload, keyed by the workload's node id. */
  podsByWorkload: Map<string, MapResource[]>;
  /** What could not be read from the cluster, and why, such as for lack of permission. */
  failures: string[];
}

/**
 * Reads the objects of a release's manifest from the cluster, since a manifest leaves out the namespace
 * Helm installs into, and has no uid or status; then the objects they own, such as what an operator created
 * for a custom resource of the release; and then the pods of the workloads among all of them.
 */
export type LoadLiveRelease = (manifests: MapResource[], releaseNamespace: string) => Promise<LiveRelease>;

/** A refused (403) GET is thrown as the bare Kubernetes `Status`, not as an error. */
const reasonOf = (error: unknown) => {
  const message = (error as { message?: unknown } | undefined)?.message;

  return typeof message === "string" ? message : getErrorMessage(error);
};

/**
 * The kinds looked through for objects owned by the release. Pods and ReplicaSets are left out: the pods
 * of a workload are shown on it. Of the kinds only referred to by name, the metadata is enough.
 */
const ownableKinds: { kind: string; apiVersion: string; plural: string; metadataOnly?: boolean }[] = [
  { kind: "StatefulSet", apiVersion: "apps/v1", plural: "statefulsets" },
  { kind: "Deployment", apiVersion: "apps/v1", plural: "deployments" },
  { kind: "DaemonSet", apiVersion: "apps/v1", plural: "daemonsets" },
  { kind: "Job", apiVersion: "batch/v1", plural: "jobs" },
  { kind: "CronJob", apiVersion: "batch/v1", plural: "cronjobs" },
  { kind: "Service", apiVersion: "v1", plural: "services" },
  { kind: "Ingress", apiVersion: "networking.k8s.io/v1", plural: "ingresses" },
  { kind: "HorizontalPodAutoscaler", apiVersion: "autoscaling/v2", plural: "horizontalpodautoscalers" },
  { kind: "PodDisruptionBudget", apiVersion: "policy/v1", plural: "poddisruptionbudgets" },
  { kind: "NetworkPolicy", apiVersion: "networking.k8s.io/v1", plural: "networkpolicies" },
  { kind: "ConfigMap", apiVersion: "v1", plural: "configmaps", metadataOnly: true },
  { kind: "Secret", apiVersion: "v1", plural: "secrets", metadataOnly: true },
  { kind: "PersistentVolumeClaim", apiVersion: "v1", plural: "persistentvolumeclaims" },
  { kind: "ServiceAccount", apiVersion: "v1", plural: "serviceaccounts", metadataOnly: true },
];

/** Asks for the metadata of the objects only, which for Secrets leaves their data where it is. */
const metadataOnly = {
  headers: { accept: "application/json;as=PartialObjectMetadataList;g=meta.k8s.io;v=v1" },
};

const listPath = (apiVersion: string, namespace: string, plural: string) =>
  `${apiVersion.includes("/") ? "/apis" : "/api"}/${apiVersion}/namespaces/${encodeURIComponent(namespace)}/${plural}`;

/**
 * The objects among `candidates` owned by one of `owners`, or by one owned in turn, each with its owner
 * in `createdBy`. The Jobs of a CronJob are left out: there is one for every run.
 */
export function ownedObjects(owners: MapResource[], candidates: MapResource[]): MapResource[] {
  const byUid = new Map(owners.flatMap((owner) => (owner.metadata.uid ? [[owner.metadata.uid, owner] as const] : [])));
  const found: MapResource[] = [];
  let added = true;

  while (added) {
    added = false;

    for (const candidate of candidates) {
      const { uid, ownerReferences } = candidate.metadata;

      if (!uid || byUid.has(uid)) continue;

      const owner = ownerReferences
        ?.map((reference) => (reference.uid ? byUid.get(reference.uid) : undefined))
        .find(Boolean);

      if (!owner || (candidate.kind === "Job" && owner.kind === "CronJob")) continue;

      const created = { ...candidate, createdBy: `${owner.kind} ${owner.metadata.name}` };

      byUid.set(uid, created);
      found.push(created);
      added = true;
    }
  }

  return found;
}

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
      init?: { headers: Record<string, string> },
    ): Promise<T | undefined> => {
      try {
        return (await apiKubeGet(
          path,
          query ? { query } : undefined,
          init as Parameters<ApiKubeGet>[2],
        )) as unknown as T;
      } catch (error) {
        failures.push(`${what}: ${reasonOf(error)}`);

        return undefined;
      }
    };

    const readLive = async (
      manifest: MapResource,
      releaseNamespace: string,
      failures: string[],
    ): Promise<{ resource: MapResource; fromCluster: boolean }> => {
      const api = apiManager.getApi(
        (candidate) => candidate.kind === manifest.kind && candidate.apiVersionWithGroup === manifest.apiVersion,
      );
      const namespace = api
        ? api.isNamespaced
          ? (manifest.metadata.namespace ?? releaseNamespace)
          : undefined
        : (manifest.metadata.namespace ?? releaseNamespace);
      const placed = { ...manifest, metadata: { ...manifest.metadata, namespace } };

      if (!api) return { resource: placed, fromCluster: false };

      const live = await getOrReport<MapResource>(
        `${manifest.kind} ${manifest.metadata.name}`,
        failures,
        api.getUrl({ name: manifest.metadata.name, namespace }),
      );

      return live?.metadata
        ? { resource: { ...live, kind: manifest.kind, apiVersion: manifest.apiVersion }, fromCluster: true }
        : { resource: placed, fromCluster: false };
    };

    /** The objects at `path` that carry the labels of `selector`; owners are checked afterwards. */
    const list = async (what: string, failures: string[], path: string, selector: Record<string, string>) => {
      const labelSelector = Object.entries(selector)
        .map(([key, value]) => `${key}=${value}`)
        .join(",");
      const result = await getOrReport<{ items?: MapResource[] }>(what, failures, path, { labelSelector });

      return result?.items ?? [];
    };

    /** The objects of the kinds an operator usually creates, in the namespaces of the release. */
    const listOwnable = async (released: MapResource[], releaseNamespace: string, failures: string[]) => {
      const namespaces = [
        ...new Set([releaseNamespace, ...released.flatMap((resource) => resource.metadata.namespace ?? [])]),
      ];
      const lists = await Promise.all(
        namespaces.flatMap((namespace) =>
          ownableKinds.map(async ({ kind, apiVersion, plural, metadataOnly: onlyMetadata }) => {
            const result = await getOrReport<{ items?: MapResource[] }>(
              `${kind} objects in ${namespace}`,
              failures,
              listPath(apiVersion, namespace, plural),
              undefined,
              onlyMetadata ? metadataOnly : undefined,
            );

            // A list leaves the kind out of its items, and a metadata list names its own.
            return (result?.items ?? []).map((item) => ({
              ...item,
              kind,
              apiVersion,
              metadata: { ...item.metadata, namespace: item.metadata?.namespace ?? namespace },
            }));
          }),
        ),
      );

      return lists.flat();
    };

    return async (manifests, releaseNamespace) => {
      const failures: string[] = [];
      const reads = await Promise.all(manifests.map((manifest) => readLive(manifest, releaseNamespace, failures)));
      const released = reads.map(({ resource }) => resource);
      // Owners are known by their uid, which only the cluster has: without one object read, there is no owner.
      const owned = reads.some(({ fromCluster }) => fromCluster)
        ? ownedObjects(released, await listOwnable(released, releaseNamespace, failures))
        : [];
      const resources = [...released, ...owned];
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
