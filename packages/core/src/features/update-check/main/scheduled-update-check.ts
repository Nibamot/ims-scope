/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import type { UpdateAvailable } from "../common/channels";
import type { UpdateCheckResult } from "../common/check-for-update";
import type { PackageManagerUpgrade } from "../common/package-manager-upgrade";

export const updateCheckIntervalMs = 24 * 60 * 60 * 1000;

export interface ScheduledUpdateCheckDependencies {
  isEnabled: () => boolean;
  checkForUpdate: () => Promise<UpdateCheckResult>;
  getPackageManagerUpgrade: () => Promise<PackageManagerUpgrade | undefined>;
  canSelfUpdate: () => Promise<boolean>;
  /** Whether to download and install an update without asking first. */
  installAutomatically: () => boolean;
  /** Downloads the update in the background; it installs when the app quits. */
  installUpdate: (update: UpdateAvailable) => void;
  notifyUpdateAvailable: (update: UpdateAvailable) => void;
  warn: (message: string) => void;
}

/**
 * One automatic check. It makes no request when the user turned automatic
 * checks off, says nothing unless there is an update to offer, and only logs a
 * warning when the check fails. An install that can update itself downloads the
 * update straight away when the user lets it, and says so once it is ready.
 */
export const runScheduledUpdateCheck = async ({
  isEnabled,
  checkForUpdate,
  getPackageManagerUpgrade,
  canSelfUpdate,
  installAutomatically,
  installUpdate,
  notifyUpdateAvailable,
  warn,
}: ScheduledUpdateCheckDependencies): Promise<void> => {
  if (!isEnabled()) {
    return;
  }

  const result = await checkForUpdate();

  switch (result.status) {
    case "update-available": {
      const upgrade = await getPackageManagerUpgrade();
      const canInstall = !upgrade && (await canSelfUpdate());
      const update: UpdateAvailable = {
        version: result.release.version,
        currentVersion: result.currentVersion,
        url: result.release.url,
        ...(upgrade ? { upgrade } : {}),
        ...(canInstall ? { canInstall } : {}),
      };

      if (canInstall && installAutomatically()) {
        installUpdate(update);
      } else {
        notifyUpdateAvailable(update);
      }
      break;
    }
    case "failed":
      warn(`[UPDATE-CHECK]: could not check for a newer release: ${result.error}`);
      break;
  }
};

export interface UpdateCheckPreferences {
  enabled: boolean;
  skippedVersion: string | undefined;
}

/**
 * Whether a change of the update preferences calls for a check right away
 * instead of at the next daily one: automatic checks were turned back on, or
 * the skipped version was cleared, so that release may be offered again.
 */
export const shouldCheckAfterPreferenceChange = (
  current: UpdateCheckPreferences,
  previous: UpdateCheckPreferences,
): boolean => {
  if (!current.enabled) {
    return false;
  }

  return !previous.enabled || (previous.skippedVersion !== undefined && current.skippedVersion === undefined);
};
