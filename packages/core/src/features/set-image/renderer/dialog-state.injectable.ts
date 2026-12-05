/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import {
  daemonSetApiInjectable,
  deploymentApiInjectable,
  podApiInjectable,
  replicaSetApiInjectable,
  statefulSetApiInjectable,
} from "@nibamot/kube-api-specifics";
import { showSuccessNotificationInjectable } from "@nibamot/notifications";
import { getInjectable } from "@ogre-tools/injectable";
import { controllerOf } from "../common/set-image";
import { SetImageDialogState } from "./dialog-state";

import type { KubeObject } from "@nibamot/kube-object";

import type { V1Pod, V1PodSpec } from "@kubernetes/client-node";

import type { SetImageKind } from "../common/set-image";
import type { PodOwner, SetImageTarget } from "./dialog-state";

interface StrategicPatcher {
  patch: (desc: { name: string; namespace: string }, data: object, strategy: "strategic") => Promise<unknown>;
}

const setImageDialogStateInjectable = getInjectable({
  id: "set-image-dialog-state",
  instantiate: (di) => {
    const apis = {
      Pod: di.inject(podApiInjectable),
      Deployment: di.inject(deploymentApiInjectable),
      StatefulSet: di.inject(statefulSetApiInjectable),
      DaemonSet: di.inject(daemonSetApiInjectable),
    };
    const replicaSetApi = di.inject(replicaSetApiInjectable);
    const showSuccessNotification = di.inject(showSuccessNotificationInjectable);

    const workloadTarget = async (kind: SetImageKind, name: string, namespace: string) => {
      const workload = await apis[kind].get({ name, namespace });
      const spec = workload?.spec as { template?: { spec?: Partial<V1PodSpec> } } | undefined;

      return workload ? { kind, name, namespace, spec: spec?.template?.spec } : undefined;
    };

    const findOwner = async (pod: KubeObject): Promise<PodOwner | undefined> => {
      const namespace = pod.getNs() ?? "";
      const controller = controllerOf(pod.metadata.ownerReferences);

      if (!controller) return undefined;

      if (controller.kind === "StatefulSet" || controller.kind === "DaemonSet") {
        return {
          label: `${controller.kind} ${controller.name}`,
          target: await workloadTarget(controller.kind, controller.name, namespace),
        };
      }

      if (controller.kind === "ReplicaSet") {
        const replicaSet = await replicaSetApi.get({ name: controller.name, namespace });
        const deployment = controllerOf(replicaSet?.metadata.ownerReferences);

        if (deployment?.kind === "Deployment") {
          return {
            label: `Deployment ${deployment.name}`,
            target: await workloadTarget("Deployment", deployment.name, namespace),
          };
        }
      }

      return { label: `${controller.kind} ${controller.name}` };
    };

    return new SetImageDialogState({
      findOwner,
      patch: async ({ kind, name, namespace }: SetImageTarget, patch: object) => {
        // The patch only names containers and their images, which every one of these kinds has.
        const api = apis[kind] as unknown as StrategicPatcher;

        await api.patch({ name, namespace }, patch, "strategic");
      },
      readPod: async (namespace, name) => {
        const pod = await apis.Pod.get({ name, namespace });

        return pod ? (pod.toPlainObject() as V1Pod) : undefined;
      },
      wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      notifySuccess: (message) => showSuccessNotification(message),
    });
  },
});

export default setImageDialogStateInjectable;
