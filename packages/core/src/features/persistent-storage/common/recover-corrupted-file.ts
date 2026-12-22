/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { getInjectionToken } from "@ogre-tools/injectable";

export interface RecoverCorruptedFileParams {
  readonly cwd: string;
  readonly configName: string;
  readonly fileExtension?: unknown;
  readonly encryptionKey?: unknown;
  readonly serialize?: unknown;
  readonly deserialize?: unknown;
}

export type CorruptedFileRecovery =
  | { readonly filePath: string; readonly backupPath: string }
  | { readonly filePath: string; readonly error: unknown };

/**
 * Moves a store file that is not valid JSON aside before the store opens it.
 * Main does this, as it loads every store before a window opens; the renderer
 * then finds a valid file, so its implementation does nothing.
 */
export const recoverCorruptedPersistentStorageFileInjectionToken = getInjectionToken<
  (params: RecoverCorruptedFileParams) => CorruptedFileRecovery | undefined
>({
  id: "recover-corrupted-persistent-storage-file-token",
});
