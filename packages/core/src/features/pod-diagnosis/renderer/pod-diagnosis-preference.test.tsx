/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { ConfigMap, Pod } from "@nibamot/kube-object";
import { fireEvent, screen } from "@testing-library/react";
import { computed } from "mobx";
import { describe, expect, it } from "vitest";
import directoryForUserDataInjectable from "../../../common/app-paths/directory-for-user-data/directory-for-user-data.injectable";
import rendererExtensionsInjectable from "../../../extensions/renderer-extensions.injectable";
import currentKubeObjectInDetailsInjectable from "../../../renderer/components/kube-object-details/current-kube-object-in-details.injectable";
import { renderFor } from "../../../renderer/components/test-utils/renderFor";
import { getDiForUnitTesting } from "../../../renderer/getDiForUnitTesting";
import preferenceDescriptorsInjectable from "../../user-preferences/common/preference-descriptors.injectable";
import userPreferencesStateInjectable from "../../user-preferences/common/state.injectable";
import podDiagnosisDetailItemInjectable from "./pod-diagnosis-detail-item.injectable";
import { PodDiagnosisPreference } from "./pod-diagnosis-preference";

import type { KubeObject } from "@nibamot/kube-object";

const metadata = (name: string, kind: string) => ({
  name,
  namespace: "shop",
  uid: `${name}-uid`,
  resourceVersion: "1",
  selfLink: `/api/v1/namespaces/shop/${kind}/${name}`,
});

const pod = new Pod({ apiVersion: "v1", kind: "Pod", metadata: metadata("api-0", "pods") });
const configMap = new ConfigMap({ apiVersion: "v1", kind: "ConfigMap", metadata: metadata("settings", "configmaps") });

const makeDi = (object?: KubeObject) => {
  const di = getDiForUnitTesting();

  di.override(directoryForUserDataInjectable, () => "/test-user-data");
  di.override(rendererExtensionsInjectable, () => computed(() => []));
  di.override(
    currentKubeObjectInDetailsInjectable,
    () => ({ value: computed(() => (object ? { object, isLoading: false } : undefined)) }) as never,
  );

  return di;
};

describe("showPodDiagnosis preference", () => {
  it("is on unless it was turned off, and only stores the change", () => {
    const { showPodDiagnosis } = makeDi().inject(preferenceDescriptorsInjectable);

    expect(showPodDiagnosis.fromStore(undefined)).toBe(true);
    expect(showPodDiagnosis.fromStore(false)).toBe(false);
    expect(showPodDiagnosis.toStore(true)).toBeUndefined();
    expect(showPodDiagnosis.toStore(false)).toBe(false);
  });

  it("turns off from its switch", () => {
    const di = makeDi();
    const state = di.inject(userPreferencesStateInjectable);

    state.showPodDiagnosis = true;
    renderFor(di)(<PodDiagnosisPreference />);

    fireEvent.click(screen.getByTestId("show-pod-diagnosis-switch"));
    expect(state.showPodDiagnosis).toBe(false);

    fireEvent.click(screen.getByTestId("show-pod-diagnosis-switch"));
    expect(state.showPodDiagnosis).toBe(true);
  });
});

describe("Diagnosis detail item", () => {
  it("is shown for a pod only while the preference is on", () => {
    const di = makeDi(pod);
    const state = di.inject(userPreferencesStateInjectable);
    const item = di.inject(podDiagnosisDetailItemInjectable);

    state.showPodDiagnosis = true;
    expect(item.enabled.get()).toBe(true);

    state.showPodDiagnosis = false;
    expect(item.enabled.get()).toBe(false);
  });

  it("is never shown for anything but a pod", () => {
    const di = makeDi(configMap);

    di.inject(userPreferencesStateInjectable).showPodDiagnosis = true;
    expect(di.inject(podDiagnosisDetailItemInjectable).enabled.get()).toBe(false);
  });
});
