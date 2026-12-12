/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { getInjectable } from "@ogre-tools/injectable";
import createLogsTabInjectable from "../../../renderer/components/dock/logs/create-logs-tab.injectable";

import type { Pod } from "@nibamot/kube-object";

export type OpenContainerLogs = (pod: Pod, container: string, previous: boolean) => void;

/**
 * Opens a Logs tab on one container of a pod, like the pod's Logs menu item, but on the given
 * container and with "Show previous terminated container" already ticked when that is where the
 * failure is.
 */
const openContainerLogsInjectable = getInjectable({
  id: "pod-diagnosis-open-container-logs",
  instantiate: (di): OpenContainerLogs => {
    const createLogsTab = di.inject(createLogsTabInjectable);

    return (pod, container, previous) => {
      createLogsTab(`Pod ${pod.getName()}`, {
        owner: pod.getOwnerRefs()[0],
        namespace: pod.getNs(),
        selectedPodId: pod.getId(),
        selectedContainer: container,
        showPrevious: previous,
      });
    };
  },
});

export default openContainerLogsInjectable;
