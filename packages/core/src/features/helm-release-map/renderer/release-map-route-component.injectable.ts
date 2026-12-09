/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { getInjectable } from "@ogre-tools/injectable";
import { routeSpecificComponentInjectionToken } from "../../../renderer/routes/route-specific-component-injection-token";
import releaseMapRouteInjectable from "../common/release-map-route.injectable";
import { ReleaseMapPage } from "./release-map-page";

const releaseMapRouteComponentInjectable = getInjectable({
  id: "release-map-route-component",

  instantiate: (di) => ({
    route: di.inject(releaseMapRouteInjectable),
    Component: ReleaseMapPage,
  }),

  injectionToken: routeSpecificComponentInjectionToken,
});

export default releaseMapRouteComponentInjectable;
