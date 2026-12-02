/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { getInjectable } from "@ogre-tools/injectable";
import { defaultTempShellImage, defaultTempShellTtlMinutes } from "../../../../common/terminal/temp-shell";
import createStorageInjectable from "../../../utils/create-storage/create-storage.injectable";

export interface TempShellPreferences {
  image: string;
  ttlMinutes: number;
}

/**
 * The image and time limit last used, so that a user of a private registry
 * types theirs once. The pull secret is not kept: secrets belong to a
 * namespace.
 */
const tempShellPreferencesInjectable = getInjectable({
  id: "temp-shell-preferences",
  instantiate: (di) =>
    di.inject(createStorageInjectable)<TempShellPreferences>("temp_shell", {
      image: defaultTempShellImage,
      ttlMinutes: defaultTempShellTtlMinutes,
    }),
});

export default tempShellPreferencesInjectable;
