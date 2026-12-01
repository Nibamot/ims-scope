/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Copyright (c) OpenLens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { isKubeStatusData, KubeStatus, Pod } from "@nibamot/kube-object";
import { KubeApi } from "../kube-api";

import type { KubeStatusData, PodLogsQuery } from "@nibamot/kube-object";

import type {
  DeleteResourceDescriptor,
  DerivedKubeApiOptions,
  KubeApiDependencies,
  ResourceDescriptor,
} from "../kube-api";

// Pod log requests go through the API server's proxy to the kubelet, which can stall
// indefinitely on a broken connection without ever erroring; bound it so the UI can recover.
const POD_LOGS_TIMEOUT_MS = 30_000;

export class PodApi extends KubeApi<Pod> {
  constructor(deps: KubeApiDependencies, opts?: DerivedKubeApiOptions) {
    super(deps, {
      ...(opts ?? {}),
      objectConstructor: Pod,
    });
  }

  async evict(resource: DeleteResourceDescriptor) {
    await this.checkPreferredVersion();
    const apiUrl = this.formatUrlForNotListing(resource);
    let response: KubeStatusData;

    try {
      response = await this.request.post<KubeStatusData>(`${apiUrl}/eviction`, {
        data: {
          apiVersion: "policy/v1",
          kind: "Eviction",
          metadata: {
            ...resource,
          },
        },
      });
    } catch (err) {
      response = err as KubeStatusData;
    }

    if (isKubeStatusData(response)) {
      const status = new KubeStatus(response);

      if (status.code >= 200 && status.code < 300) {
        return status.getExplanation();
      } else {
        throw status.getExplanation();
      }
    }

    return response;
  }

  async forceDelete(resource: DeleteResourceDescriptor) {
    return this.delete({
      ...resource,
      deleteOptions: {
        gracePeriodSeconds: 0,
        propagationPolicy: "Background",
      },
    });
  }

  async deleteWithFinalizers(resource: DeleteResourceDescriptor) {
    // First, try to patch the object to remove finalizers
    try {
      await this.patch(resource, {
        metadata: {
          finalizers: [],
        },
      });
    } catch (error) {
      // If patching fails, continue with force delete
      console.warn("Failed to remove finalizers, proceeding with force delete", error);
    }

    // Then force delete
    return this.forceDelete(resource);
  }

  async getLogs(params: ResourceDescriptor, query?: PodLogsQuery, signal?: AbortSignal): Promise<string> {
    const path = `${this.getUrl(params)}/log`;
    const timeout = AbortSignal.timeout(POD_LOGS_TIMEOUT_MS);

    const logs = await this.request.get(
      path,
      { query },
      { signal: signal ? AbortSignal.any([signal, timeout]) : timeout },
    );

    if (typeof logs !== "string") {
      return "";
    }

    return logs;
  }
}
