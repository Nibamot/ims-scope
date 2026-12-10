/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { isNewerVersion, toVersion } from "./release";

import type { LatestRelease } from "./release";

export type UpdateCheckResult =
  | { status: "update-available"; currentVersion: string; release: LatestRelease }
  | { status: "skipped"; currentVersion: string; release: LatestRelease }
  | { status: "up-to-date"; currentVersion: string; release: LatestRelease }
  | { status: "failed"; currentVersion: string; error: string };

export interface CheckForUpdateDependencies {
  currentVersion: string;
  requestLatestRelease: () => Promise<LatestRelease>;
  /** The version the user chose to skip, if any. */
  skippedVersion: string | undefined;
}

/**
 * Asks for the latest release and says what to tell the user about it. It never
 * throws: a failed request becomes a `failed` result for the caller to report.
 */
export const checkForUpdate = async ({
  currentVersion,
  requestLatestRelease,
  skippedVersion,
}: CheckForUpdateDependencies): Promise<UpdateCheckResult> => {
  let release: LatestRelease;

  try {
    release = await requestLatestRelease();
  } catch (error) {
    return { status: "failed", currentVersion, error: error instanceof Error ? error.message : String(error) };
  }

  if (!isNewerVersion(release.version, currentVersion)) {
    return { status: "up-to-date", currentVersion, release };
  }

  if (skippedVersion && toVersion(skippedVersion) === release.version) {
    return { status: "skipped", currentVersion, release };
  }

  return { status: "update-available", currentVersion, release };
};
