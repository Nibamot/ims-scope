/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import process from "node:process";
import { loggerInjectionToken } from "@nibamot/logger";
import { getInjectable } from "@ogre-tools/injectable";
import { autoUpdater as squirrel } from "electron";
import { waitForSquirrel } from "./wait-for-squirrel";

import type { AppUpdater as ElectronAppUpdater } from "electron-updater";

/** Squirrel only reads the downloaded file from a local server, so it answers within seconds. */
const squirrelTimeoutMs = 5 * 60 * 1000;

export interface AppUpdater {
  /**
   * Finds the latest release's update files and downloads the update for this platform and
   * architecture. Resolves with the version downloaded, which installs when the app quits, and
   * rejects when the update cannot install (on macOS, when Squirrel refuses its code signature).
   */
  download: () => Promise<string>;
  /** Installs a downloaded update during the app's own quit, without starting it again. */
  installOnQuit: () => Promise<void>;
  /** Quits now, installs the downloaded update and starts the new version. */
  restartToUpdate: () => void;
}

/**
 * electron-updater, set up to download only when asked to. Each download is checked against the
 * SHA-512 in the release's update file, and the installed app against the signature of the
 * running one where the platform supports it.
 */
const appUpdaterInjectable = getInjectable({
  id: "app-updater",
  instantiate: (di): AppUpdater => {
    const logger = di.inject(loggerInjectionToken);
    let updater: Promise<ElectronAppUpdater> | undefined;
    let downloaded = false;

    // Loaded on first use, so the app never reads the updater's config unless it updates itself
    const getUpdater = () =>
      (updater ??= import("electron-updater").then((loaded) => {
        // A CommonJS package: from the ESM main bundle, autoUpdater (a lazy getter) is only on
        // the default export, which is its module.exports; it is not a detectable named export
        const { autoUpdater } = loaded.default ?? loaded;

        autoUpdater.autoDownload = false;
        // Needed on macOS for Squirrel to fetch the update; on Windows and Linux the install
        // during the app's quit (installOnQuit) does the work, as the app ends with app.exit()
        autoUpdater.autoInstallOnAppQuit = true;
        autoUpdater.allowPrerelease = false;
        autoUpdater.allowDowngrade = false;
        autoUpdater.logger = {
          info: (message) => logger.info(`[UPDATE-CHECK]: ${String(message)}`),
          warn: (message) => logger.warn(`[UPDATE-CHECK]: ${String(message)}`),
          error: (message) => logger.error(`[UPDATE-CHECK]: ${String(message)}`),
          debug: (message) => logger.debug(`[UPDATE-CHECK]: ${String(message)}`),
        };

        return autoUpdater;
      }));

    return {
      download: async () => {
        const autoUpdater = await getUpdater();
        const result = await autoUpdater.checkForUpdates();

        if (!result?.isUpdateAvailable) {
          throw new Error("the latest release has no update for this version, platform and architecture");
        }

        if (process.platform === "darwin") {
          const staging = waitForSquirrel(squirrel, squirrelTimeoutMs);

          try {
            await Promise.all([autoUpdater.downloadUpdate(), staging.staged]);
          } finally {
            staging.cancel();
          }
        } else {
          await autoUpdater.downloadUpdate();
        }

        downloaded = true;

        return result.updateInfo.version;
      },
      installOnQuit: async () => {
        // Squirrel installs a macOS update by itself once the app has exited
        if (!downloaded || process.platform === "darwin") {
          return;
        }

        // Starts the installer, which waits for the app to exit; it runs only once
        (await getUpdater()).quitAndInstall(true, false);
      },
      restartToUpdate: () => {
        if (downloaded) {
          // Silent: no installer window, and the new version starts once installed
          void getUpdater().then((autoUpdater) => autoUpdater.quitAndInstall(true, true));
        }
      },
    };
  },
  causesSideEffects: true,
});

export default appUpdaterInjectable;
