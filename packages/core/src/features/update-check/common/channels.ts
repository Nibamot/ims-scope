/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import type { MessageChannel } from "@nibamot/messaging";

import type { PackageManagerUpgrade } from "./package-manager-upgrade";

export interface UpdateAvailable {
  version: string;
  currentVersion: string;
  url: string;
  /** Set when a package manager owns the install and should do the update. */
  upgrade?: PackageManagerUpgrade;
  /** Set when the app can download and install this update itself. */
  canInstall?: boolean;
}

/** A downloaded update, which is installed when the app quits. */
export interface UpdateDownloaded {
  version: string;
  currentVersion: string;
  url: string;
}

/** An update the user asked to install, which could not be downloaded. */
export interface UpdateInstallFailed {
  version: string;
  url: string;
  error: string;
}

export const updateAvailableChannel: MessageChannel<UpdateAvailable> = {
  id: "update-check-update-available",
};

/** From the window: download the offered update; it installs when the app quits. */
export const installUpdateChannel: MessageChannel<UpdateAvailable> = {
  id: "update-check-install-update",
};

/** From the window: quit now and install the downloaded update. */
export const restartToUpdateChannel: MessageChannel<void> = {
  id: "update-check-restart-to-update",
};

export const updateDownloadedChannel: MessageChannel<UpdateDownloaded> = {
  id: "update-check-update-downloaded",
};

export const updateInstallFailedChannel: MessageChannel<UpdateInstallFailed> = {
  id: "update-check-update-install-failed",
};
