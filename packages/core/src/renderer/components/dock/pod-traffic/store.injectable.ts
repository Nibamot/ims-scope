/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { getInjectable } from "@ogre-tools/injectable";
import createTerminalApiInjectable from "../../../api/create-terminal-api.injectable";
import { PodTrafficStore } from "./store";

const podTrafficStoreInjectable = getInjectable({
  id: "pod-traffic-store",
  instantiate: (di) => new PodTrafficStore({ createTerminalApi: di.inject(createTerminalApiInjectable) }),
});

export default podTrafficStoreInjectable;
