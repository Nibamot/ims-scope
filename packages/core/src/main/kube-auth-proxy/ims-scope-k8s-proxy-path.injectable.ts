/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Copyright (c) OpenLens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { getInjectable } from "@ogre-tools/injectable";
import bundledBinaryPathInjectable from "../../common/utils/bundled-binary-path.injectable";

const imsScopeK8sProxyPathInjectable = getInjectable({
  id: "ims-scope-k8s-proxy-path",
  instantiate: (di) => {
    const path = di.inject(bundledBinaryPathInjectable, "ims-scope-k8s-proxy");
    return path;
  },
});

export default imsScopeK8sProxyPathInjectable;
