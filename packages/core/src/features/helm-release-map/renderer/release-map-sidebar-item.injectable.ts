/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { sidebarItemInjectionToken } from "@nibamot/cluster-sidebar";
import { getInjectable } from "@ogre-tools/injectable";
import workloadsSidebarItemInjectable from "../../../renderer/components/workloads/workloads-sidebar-item.injectable";
import routeIsActiveInjectable from "../../../renderer/routes/route-is-active.injectable";
import navigateToReleaseMapInjectable from "../common/navigate-to-release-map.injectable";
import releaseMapRouteInjectable from "../common/release-map-route.injectable";

const releaseMapSidebarItemInjectable = getInjectable({
  id: "sidebar-item-release-map",

  instantiate: (di) => {
    const route = di.inject(releaseMapRouteInjectable);
    const navigateToReleaseMap = di.inject(navigateToReleaseMapInjectable);

    return {
      parentId: workloadsSidebarItemInjectable.id,
      title: "Release Map",
      onClick: () => navigateToReleaseMap(),
      isActive: di.inject(routeIsActiveInjectable, route),
      isVisible: route.isEnabled,
      orderNumber: 90,
    };
  },

  injectionToken: sidebarItemInjectionToken,
});

export default releaseMapSidebarItemInjectable;
