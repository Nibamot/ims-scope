/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { getInjectable } from "@ogre-tools/injectable";
import { preferenceItemInjectionToken } from "../../preferences/renderer/preference-items/preference-item-injection-token";
import { UpdatesPreference } from "./updates-preference";

const updatesPreferenceBlockInjectable = getInjectable({
  id: "updates-preference-item",

  instantiate: () => ({
    kind: "block" as const,
    id: "updates",
    parentId: "application-page",
    orderNumber: 35,
    Component: UpdatesPreference,
  }),

  injectionToken: preferenceItemInjectionToken,
});

export default updatesPreferenceBlockInjectable;
