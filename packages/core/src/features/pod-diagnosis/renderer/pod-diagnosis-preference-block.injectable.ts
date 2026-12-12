/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { getInjectable } from "@ogre-tools/injectable";
import { preferenceItemInjectionToken } from "../../preferences/renderer/preference-items/preference-item-injection-token";
import { PodDiagnosisPreference } from "./pod-diagnosis-preference";

const podDiagnosisPreferenceBlockInjectable = getInjectable({
  id: "pod-diagnosis-preference-item",

  instantiate: () => ({
    kind: "block" as const,
    id: "pod-diagnosis",
    parentId: "kubernetes-page",
    // After the Logs block (40)
    orderNumber: 45,
    Component: PodDiagnosisPreference,
  }),

  injectionToken: preferenceItemInjectionToken,
});

export default podDiagnosisPreferenceBlockInjectable;
