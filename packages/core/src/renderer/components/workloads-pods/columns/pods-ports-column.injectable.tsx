/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { podListLayoutColumnInjectionToken } from "@nibamot/list-layout";
import { getInjectable } from "@ogre-tools/injectable";
import { getPodPorts, PodPorts } from "../pod-ports";
import { COLUMN_PRIORITY } from "./column-priority";

const columnId = "ports";

export const podsPortsColumnInjectable = getInjectable({
  id: "pods-ports-column",
  instantiate: () => ({
    id: columnId,
    kind: "Pod",
    apiVersion: "v1",
    priority: COLUMN_PRIORITY.PORTS,
    content: (pod) => <PodPorts pod={pod} />,
    header: { title: "Ports", className: "ports", sortBy: columnId, id: columnId },
    sortingCallBack: (pod) => getPodPorts(pod)[0]?.containerPort,
  }),
  injectionToken: podListLayoutColumnInjectionToken,
});
