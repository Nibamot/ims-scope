/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { releasePageUrl } from "../common/release";

import type { UpdateAvailable, UpdateDownloaded, UpdateInstallFailed } from "../common/channels";

export interface SelfUpdaterDependencies {
  /** Downloads the latest release's update, resolving with its version. */
  download: () => Promise<string>;
  notifyDownloaded: (update: UpdateDownloaded) => void;
  notifyFailed: (failure: UpdateInstallFailed) => void;
  /** Offers the release page instead, as for an install that cannot update itself. */
  notifyUpdateAvailable: (update: UpdateAvailable) => void;
  warn: (message: string) => void;
}

export interface InstallUpdateOptions {
  /** The user asked for it, so a failure is reported to them rather than only logged. */
  userInitiated: boolean;
}

export interface SelfUpdater {
  install: (update: UpdateAvailable, options: InstallUpdateOptions) => Promise<void>;
}

/**
 * Downloads an update in the background. Once downloaded it installs when the app quits, or
 * right away if the user chooses to restart. A download is never started twice, and an update
 * that is already downloaded is only announced again when the user asks for it.
 */
export const createSelfUpdater = ({
  download,
  notifyDownloaded,
  notifyFailed,
  notifyUpdateAvailable,
  warn,
}: SelfUpdaterDependencies): SelfUpdater => {
  let downloading: Promise<void> | undefined;
  let downloaded: UpdateDownloaded | undefined;

  const start = (update: UpdateAvailable, { userInitiated }: InstallUpdateOptions) =>
    download()
      .then((version) => {
        // The release may have moved on since the check; what was downloaded is what installs
        downloaded = { version, currentVersion: update.currentVersion, url: releasePageUrl(version) };
        notifyDownloaded(downloaded);
      })
      .catch((error) => {
        const message = error instanceof Error ? error.message : String(error);

        warn(`[UPDATE-CHECK]: could not download ${update.version}: ${message}`);

        if (userInitiated) {
          notifyFailed({ version: update.version, url: update.url, error: message });
        } else {
          const { canInstall: _, ...withoutInstall } = update;

          notifyUpdateAvailable(withoutInstall);
        }
      })
      .finally(() => {
        downloading = undefined;
      });

  return {
    install: (update, options) => {
      if (downloaded) {
        if (options.userInitiated) {
          notifyDownloaded(downloaded);
        }

        return Promise.resolve();
      }

      return (downloading ??= start(update, options));
    },
  };
};
