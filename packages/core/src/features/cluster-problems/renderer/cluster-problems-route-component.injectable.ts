/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { getInjectable } from "@ogre-tools/injectable";
import { routeSpecificComponentInjectionToken } from "../../../renderer/routes/route-specific-component-injection-token";
import clusterProblemsRouteInjectable from "../common/cluster-problems-route.injectable";
import { ClusterProblemsPage } from "./cluster-problems-page";

const clusterProblemsRouteComponentInjectable = getInjectable({
  id: "cluster-problems-route-component",

  instantiate: (di) => ({
    route: di.inject(clusterProblemsRouteInjectable),
    Component: ClusterProblemsPage,
  }),

  injectionToken: routeSpecificComponentInjectionToken,
});

export default clusterProblemsRouteComponentInjectable;
