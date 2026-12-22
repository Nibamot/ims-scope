/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import fs from "node:fs";
import path from "node:path";

import type { CorruptedFileRecovery, RecoverCorruptedFileParams } from "../common/recover-corrupted-file";

const backupPathFor = (filePath: string) => {
  const timestamp = new Date().toISOString().replaceAll(":", "-").replaceAll(".", "-");

  for (let index = 0; ; index++) {
    const suffix = index === 0 ? "" : `-${index}`;
    const backupPath = `${filePath}.broken-${timestamp}${suffix}`;

    if (!fs.existsSync(backupPath)) {
      return backupPath;
    }
  }
};

const isValidJson = (contents: string) => {
  try {
    // Parsed as conf 15 parses it: a byte order mark, which a text editor may
    // save the file with, makes conf fail too, so such a file is moved aside.
    JSON.parse(contents);

    return true;
  } catch {
    return false;
  }
};

/**
 * Moves a store file that is not valid JSON aside, so that `conf` starts the
 * store from its defaults. `conf`'s own `clearInvalidConfig` overwrites such a
 * file with the defaults, which leaves nothing to restore the store from.
 *
 * Only a plain JSON store in `<cwd>/<configName>.json` is checked, which every
 * application store is; any other store, and a file that is missing or cannot
 * be read, is left for `conf` to handle. When the file cannot be moved, the
 * error is returned and `conf` fails on the file as it would without this.
 */
export const recoverCorruptedConfigFile = ({
  cwd,
  configName,
  fileExtension,
  encryptionKey,
  serialize,
  deserialize,
}: RecoverCorruptedFileParams): CorruptedFileRecovery | undefined => {
  if ([fileExtension, encryptionKey, serialize, deserialize].some((option) => option !== undefined)) {
    return undefined;
  }

  const filePath = path.resolve(cwd, `${configName}.json`);
  let contents: string;

  try {
    contents = fs.readFileSync(filePath, "utf-8");
  } catch {
    return undefined;
  }

  if (isValidJson(contents)) {
    return undefined;
  }

  const backupPath = backupPathFor(filePath);

  try {
    fs.renameSync(filePath, backupPath);
  } catch (error) {
    return { filePath, error };
  }

  return { filePath, backupPath };
};
