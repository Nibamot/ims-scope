/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { getInjectable } from "@ogre-tools/injectable";
import { podSniffTargetName } from "../../../../common/terminal/pod-sniff";
import { TabKind } from "../dock/store";
import dockStoreInjectable from "../dock/store.injectable";

import type { PodSniffSpec } from "../../../../common/terminal/pod-sniff";

export type CreatePodTrafficTab = (podSniff: PodSniffSpec) => void;

/**
 * Opens a Traffic tab, which starts its capture as soon as it is shown.
 */
const createPodTrafficTabInjectable = getInjectable({
  id: "create-pod-traffic-tab",
  instantiate: (di): CreatePodTrafficTab => {
    const dockStore = di.inject(dockStoreInjectable);

    return (podSniff) => {
      dockStore.createTab({ title: `Traffic: ${podSniffTargetName(podSniff)}`, podSniff, kind: TabKind.POD_TRAFFIC });
    };
  },
});

export default createPodTrafficTabInjectable;
