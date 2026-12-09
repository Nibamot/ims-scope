/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { getInjectable } from "@ogre-tools/injectable";
import { navigateToRouteInjectionToken } from "../../../common/front-end-routing/navigate-to-route-injection-token";
import releaseMapRouteInjectable from "./release-map-route.injectable";

import type { ReleaseMapPathParameters } from "./release-map-route.injectable";

export type NavigateToReleaseMap = (parameters?: ReleaseMapPathParameters) => void;

const navigateToReleaseMapInjectable = getInjectable({
  id: "navigate-to-release-map",

  instantiate: (di): NavigateToReleaseMap => {
    const navigateToRoute = di.inject(navigateToRouteInjectionToken);
    const route = di.inject(releaseMapRouteInjectable);

    return (parameters) => navigateToRoute(route, { parameters });
  },
});

export default navigateToReleaseMapInjectable;
