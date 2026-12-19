/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { getInjectable } from "@ogre-tools/injectable";
import podTrafficStoreInjectable from "./store.injectable";

import type { TabId } from "../dock/store";

const clearPodTrafficTabDataInjectable = getInjectable({
  id: "clear-pod-traffic-tab-data",
  instantiate: (di) => {
    const store = di.inject(podTrafficStoreInjectable);

    return (tabId: TabId): void => store.destroy(tabId);
  },
});

export default clearPodTrafficTabDataInjectable;
