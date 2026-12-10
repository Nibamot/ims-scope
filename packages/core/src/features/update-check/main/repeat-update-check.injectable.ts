/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { getInjectable } from "@ogre-tools/injectable";

export type RepeatUpdateCheck = (check: () => void, intervalMs: number) => void;

const repeatUpdateCheckInjectable = getInjectable({
  id: "repeat-update-check",
  instantiate: (): RepeatUpdateCheck => (check, intervalMs) => {
    setInterval(check, intervalMs);
  },
  causesSideEffects: true,
});

export default repeatUpdateCheckInjectable;
