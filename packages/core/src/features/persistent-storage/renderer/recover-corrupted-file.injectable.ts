/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { getInjectable } from "@ogre-tools/injectable";
import { recoverCorruptedPersistentStorageFileInjectionToken } from "../common/recover-corrupted-file";

const recoverCorruptedPersistentStorageFileInjectable = getInjectable({
  id: "recover-corrupted-persistent-storage-file",
  instantiate: () => () => undefined,
  injectionToken: recoverCorruptedPersistentStorageFileInjectionToken,
});

export default recoverCorruptedPersistentStorageFileInjectable;
