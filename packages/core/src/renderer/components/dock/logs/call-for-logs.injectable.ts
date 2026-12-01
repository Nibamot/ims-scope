/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Copyright (c) OpenLens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { podApiInjectable } from "@nibamot/kube-api-specifics";
import { getInjectable } from "@ogre-tools/injectable";

import type { ResourceDescriptor } from "@nibamot/kube-api";
import type { PodLogsQuery } from "@nibamot/kube-object";

export type CallForLogs = (params: ResourceDescriptor, query?: PodLogsQuery, signal?: AbortSignal) => Promise<string>;

const callForLogsInjectable = getInjectable({
  id: "call-for-logs",
  instantiate: (di): CallForLogs => {
    const api = di.inject(podApiInjectable);

    return (params, query, signal) => api.getLogs(params, query, signal);
  },
});

export default callForLogsInjectable;
