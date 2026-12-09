/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { getInjectable } from "@ogre-tools/injectable";

import type { PodSniffCapture } from "./pod-sniff-capture";

/**
 * The captures of pod traffic that are starting, running, or ended a moment
 * ago, by terminal id, for a tab that reconnects to find its own.
 */
export type RunningPodSniffs = Map<string, PodSniffCapture>;

const runningPodSniffsInjectable = getInjectable({
  id: "running-pod-sniffs",
  instantiate: (): RunningPodSniffs => new Map(),
});

export default runningPodSniffsInjectable;
