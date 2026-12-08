/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { daemonSetApiInjectable, deploymentApiInjectable, statefulSetApiInjectable } from "@nibamot/kube-api-specifics";
import { showSuccessNotificationInjectable } from "@nibamot/notifications";
import { getInjectable } from "@ogre-tools/injectable";
import apiKubeGetInjectable from "../../../renderer/k8s/api-kube-get.injectable";
import { controllerRevisions, deploymentRevisions } from "../common/rollout-history";
import { RolloutHistoryDialogState } from "./dialog-state";

import type { ControllerRevisionLike, ReplicaSetLike } from "../common/rollout-history";
import type { RolloutWorkload } from "./dialog-state";

interface Patcher {
  patch: (desc: { name: string; namespace: string }, data: object, strategy: "json" | "strategic") => Promise<unknown>;
}

const rolloutHistoryDialogStateInjectable = getInjectable({
  id: "rollout-history-dialog-state",
  instantiate: (di) => {
    const apis = {
      Deployment: di.inject(deploymentApiInjectable),
      StatefulSet: di.inject(statefulSetApiInjectable),
      DaemonSet: di.inject(daemonSetApiInjectable),
    };
    const apiKubeGet = di.inject(apiKubeGetInjectable);
    const showSuccessNotification = di.inject(showSuccessNotificationInjectable);

    /**
     * The objects of a kind in the workload's namespace that carry its selector's labels. Owners are
     * checked afterwards, so a selector narrowed to its `matchLabels` only lists more, never fewer.
     */
    const listInNamespace = async <T>(workload: RolloutWorkload, resource: string): Promise<T[]> => {
      const current = await apis[workload.kind].get({ name: workload.name, namespace: workload.namespace });
      const matchLabels = (current?.spec as { selector?: { matchLabels?: Record<string, string> } } | undefined)
        ?.selector?.matchLabels;
      const labelSelector = Object.entries(matchLabels ?? {})
        .map(([key, value]) => `${key}=${value}`)
        .join(",");
      const path = `/apis/apps/v1/namespaces/${encodeURIComponent(workload.namespace)}/${resource}`;
      const list = (await apiKubeGet(path, labelSelector ? { query: { labelSelector } } : undefined)) as unknown as {
        items?: T[];
      };

      return list?.items ?? [];
    };

    return new RolloutHistoryDialogState({
      listRevisions: async (workload) =>
        workload.kind === "Deployment"
          ? deploymentRevisions(workload.uid, await listInNamespace<ReplicaSetLike>(workload, "replicasets"))
          : controllerRevisions(
              workload.uid,
              await listInNamespace<ControllerRevisionLike>(workload, "controllerrevisions"),
            ),
      patch: async ({ kind, name, namespace }, { strategy, patch }) => {
        const api = apis[kind] as unknown as Patcher;

        await api.patch({ name, namespace }, patch as object, strategy);
      },
      notifySuccess: (message) => showSuccessNotification(message),
    });
  },
});

export default rolloutHistoryDialogStateInjectable;
