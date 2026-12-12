/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { getInjectable } from "@ogre-tools/injectable";
import { computed } from "mobx";
import currentKubeObjectInDetailsInjectable from "../../../renderer/components/kube-object-details/current-kube-object-in-details.injectable";
import { isPod } from "../../../renderer/components/kube-object-details/kube-object-detail-items/implementations/pod-detail-item.injectable";
import { kubeObjectDetailItemInjectionToken } from "../../../renderer/components/kube-object-details/kube-object-detail-items/kube-object-detail-item-injection-token";
import userPreferencesStateInjectable from "../../user-preferences/common/state.injectable";
import { PodDiagnosis } from "./pod-diagnosis";

const podDiagnosisDetailItemInjectable = getInjectable({
  id: "pod-diagnosis-detail-item",

  instantiate: (di) => {
    const kubeObject = di.inject(currentKubeObjectInDetailsInjectable);
    const preferences = di.inject(userPreferencesStateInjectable);

    return {
      Component: PodDiagnosis,
      enabled: computed(() => preferences.showPodDiagnosis && isPod(kubeObject.value.get()?.object)),
      // Above the metrics (-1), metadata (0) and pod details (10): the first thing seen
      orderNumber: -2,
    };
  },

  injectionToken: kubeObjectDetailItemInjectionToken,
});

export default podDiagnosisDetailItemInjectable;
