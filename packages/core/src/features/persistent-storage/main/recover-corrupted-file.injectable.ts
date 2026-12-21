/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { getInjectable } from "@ogre-tools/injectable";
import { recoverCorruptedPersistentStorageFileInjectionToken } from "../common/recover-corrupted-file";
import { recoverCorruptedConfigFile } from "./recover-corrupted-config-file";

const recoverCorruptedPersistentStorageFileInjectable = getInjectable({
  id: "recover-corrupted-persistent-storage-file",
  instantiate: () => recoverCorruptedConfigFile,
  injectionToken: recoverCorruptedPersistentStorageFileInjectionToken,
  causesSideEffects: true,
});

export default recoverCorruptedPersistentStorageFileInjectable;
