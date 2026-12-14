/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { getInjectable } from "@ogre-tools/injectable";
import { navigateToRouteInjectionToken } from "../../../common/front-end-routing/navigate-to-route-injection-token";
import clusterProblemsRouteInjectable from "./cluster-problems-route.injectable";

const navigateToClusterProblemsInjectable = getInjectable({
  id: "navigate-to-cluster-problems",

  instantiate: (di) => {
    const navigateToRoute = di.inject(navigateToRouteInjectionToken);
    const route = di.inject(clusterProblemsRouteInjectable);

    return () => navigateToRoute(route);
  },
});

export default navigateToClusterProblemsInjectable;
