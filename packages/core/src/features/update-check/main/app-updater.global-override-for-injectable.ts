/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { getGlobalOverride } from "@nibamot/test-utils";
import appUpdaterInjectable from "./app-updater.injectable";

// Tests never download a release.
export default getGlobalOverride(appUpdaterInjectable, () => ({
  download: async () => {
    throw new Error("Tried to download an update in a test");
  },
  installOnQuit: async () => {},
  restartToUpdate: () => {},
}));
