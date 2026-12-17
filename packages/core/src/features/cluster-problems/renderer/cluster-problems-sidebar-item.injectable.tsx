/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { sidebarItemInjectionToken } from "@nibamot/cluster-sidebar";
import { Icon } from "@nibamot/icon";
import { getInjectable } from "@ogre-tools/injectable";
import { SidebarMenuItem, sidebarMenuItemIds } from "../../../common/sidebar-menu-items-starting-order";
import routeIsActiveInjectable from "../../../renderer/routes/route-is-active.injectable";
import { getClusterPageMenuOrderInjectable } from "../../user-preferences/common/cluster-page-menu-order.injectable";
import clusterProblemsRouteInjectable from "../common/cluster-problems-route.injectable";
import navigateToClusterProblemsInjectable from "../common/navigate-to-cluster-problems.injectable";
import { ProblemCountBadge } from "./problem-count-badge";

const id = SidebarMenuItem.Problems;

const clusterProblemsSidebarItemInjectable = getInjectable({
  id,

  instantiate: (di) => {
    const route = di.inject(clusterProblemsRouteInjectable);
    const getClusterPageMenuOrder = di.inject(getClusterPageMenuOrderInjectable);

    return {
      parentId: null,
      title: "Problems",
      getIcon: () => <Icon material="report_problem" />,
      getBadge: () => <ProblemCountBadge />,
      onClick: di.inject(navigateToClusterProblemsInjectable),
      isActive: di.inject(routeIsActiveInjectable, route),
      isVisible: route.isEnabled,
      orderNumber: getClusterPageMenuOrder(id, sidebarMenuItemIds[id]),
    };
  },

  injectionToken: sidebarItemInjectionToken,
});

export default clusterProblemsSidebarItemInjectable;
