/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { getInjectable } from "@ogre-tools/injectable";
import { computed } from "mobx";
import routePathParametersInjectable from "../../../renderer/routes/route-path-parameters.injectable";
import releaseMapRouteInjectable from "../common/release-map-route.injectable";

const releaseMapRouteParametersInjectable = getInjectable({
  id: "release-map-route-parameters",

  instantiate: (di) => {
    const route = di.inject(releaseMapRouteInjectable);
    const pathParameters = di.inject(routePathParametersInjectable, route);

    return {
      namespace: computed(() => pathParameters.get().namespace),
      name: computed(() => pathParameters.get().name),
    };
  },
});

export default releaseMapRouteParametersInjectable;
