/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { getInjectable } from "@ogre-tools/injectable";
import { computed } from "mobx";
import { frontEndRouteInjectionToken } from "../../../common/front-end-routing/front-end-route-injection-token";

import type { Route } from "../../../common/front-end-routing/front-end-route-injection-token";

export interface ReleaseMapPathParameters {
  namespace?: string;
  name?: string;
}

/** The map of a Helm release among the workloads, with the release in the path. */
const releaseMapRouteInjectable = getInjectable({
  id: "release-map-route",

  instantiate: (): Route<ReleaseMapPathParameters> => ({
    path: "/workloads/release-map/:namespace?/:name?",
    clusterFrame: true,
    isEnabled: computed(() => true),
  }),

  injectionToken: frontEndRouteInjectionToken,
});

export default releaseMapRouteInjectable;
