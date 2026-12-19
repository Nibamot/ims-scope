/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { getInjectable } from "@ogre-tools/injectable";
import { defaultPodSniffDurationMinutes, defaultPodSniffInterface } from "../../../common/terminal/pod-sniff";
import { defaultTempShellImage } from "../../../common/terminal/temp-shell";
import createStorageInjectable from "../../utils/create-storage/create-storage.injectable";

import type { PodSniffViewer } from "../../../common/terminal/pod-sniff";

export interface PodSniffPreferences {
  image: string;
  interface: string;
  durationMinutes: number;
  wiresharkPath: string;
  viewer: PodSniffViewer;
}

/**
 * What was used last, so that a custom image or Wireshark path is typed once.
 * The filter and packet limit are not kept: they belong to one capture.
 */
const podSniffPreferencesInjectable = getInjectable({
  id: "pod-sniff-preferences",
  instantiate: (di) =>
    di.inject(createStorageInjectable)<PodSniffPreferences>("pod_sniff", {
      image: defaultTempShellImage,
      interface: defaultPodSniffInterface,
      durationMinutes: defaultPodSniffDurationMinutes,
      wiresharkPath: "",
      viewer: "wireshark",
    }),
});

export default podSniffPreferencesInjectable;
