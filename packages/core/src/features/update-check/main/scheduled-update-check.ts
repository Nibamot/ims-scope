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
  notifyUpdateAvailable: (update: UpdateAvailable) => void;
  warn: (message: string) => void;
}

/**
 * One automatic check. It makes no request when the user turned automatic
 * checks off, says nothing unless there is an update to offer, and only logs a
 * warning when the check fails.
 */
export const runScheduledUpdateCheck = async ({
  isEnabled,
  checkForUpdate,
  getPackageManagerUpgrade,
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

      notifyUpdateAvailable({
        version: result.release.version,
        currentVersion: result.currentVersion,
        url: result.release.url,
        ...(upgrade ? { upgrade } : {}),
      });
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
