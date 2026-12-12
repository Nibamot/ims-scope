/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

/** The events of Electron's native autoUpdater (Squirrel.Mac) that tell how staging went. */
export interface SquirrelUpdater {
  once(event: "update-downloaded", listener: () => void): unknown;
  once(event: "error", listener: (error: Error) => void): unknown;
  removeListener(event: "update-downloaded", listener: () => void): unknown;
  removeListener(event: "error", listener: (error: Error) => void): unknown;
}

export interface SquirrelStaging {
  /** Resolves once Squirrel has verified and staged the update, rejects when it refuses it. */
  staged: Promise<void>;
  /** Stops listening, for when the download failed before Squirrel got the update. */
  cancel: () => void;
}

/**
 * On macOS electron-updater's download resolves once it has handed the update to Squirrel, before
 * Squirrel has checked the update's code signature against the running app and staged it. Only a
 * staged update installs, so listen for Squirrel's verdict before announcing the update. Start
 * listening before the download starts: Squirrel can answer before the download resolves.
 */
export const waitForSquirrel = (squirrel: SquirrelUpdater, timeoutMs: number): SquirrelStaging => {
  let cancel = () => {};

  const staged = new Promise<void>((resolve, reject) => {
    const onDownloaded = () => {
      cancel();
      resolve();
    };
    const onError = (error: Error) => {
      cancel();
      reject(error);
    };
    const timeout = setTimeout(() => {
      cancel();
      reject(new Error(`Squirrel did not stage the update within ${Math.round(timeoutMs / 1000)} seconds`));
    }, timeoutMs);

    cancel = () => {
      clearTimeout(timeout);
      squirrel.removeListener("update-downloaded", onDownloaded);
      squirrel.removeListener("error", onError);
    };

    squirrel.once("update-downloaded", onDownloaded);
    squirrel.once("error", onError);
  });

  return { staged, cancel: () => cancel() };
};
