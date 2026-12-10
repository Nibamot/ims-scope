/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import type { UpdateAvailable } from "../common/channels";
import type { UpdateCheckResult } from "../common/check-for-update";

export const updateCheckIntervalMs = 24 * 60 * 60 * 1000;

export interface ScheduledUpdateCheckDependencies {
  isEnabled: () => boolean;
  checkForUpdate: () => Promise<UpdateCheckResult>;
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
  notifyUpdateAvailable,
  warn,
}: ScheduledUpdateCheckDependencies): Promise<void> => {
  if (!isEnabled()) {
    return;
  }

  const result = await checkForUpdate();

  switch (result.status) {
    case "update-available":
      notifyUpdateAvailable({
        version: result.release.version,
        currentVersion: result.currentVersion,
        url: result.release.url,
      });
      break;
    case "failed":
      warn(`[UPDATE-CHECK]: could not check for a newer release: ${result.error}`);
      break;
  }
};
