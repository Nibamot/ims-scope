/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { checkForUpdate } from "../common/check-for-update";
import { releasePageUrl } from "../common/release";
import { runScheduledUpdateCheck } from "./scheduled-update-check";

import type { UpdateAvailable } from "../common/channels";
import type { LatestRelease } from "../common/release";

describe("runScheduledUpdateCheck", () => {
  let requestLatestRelease: ReturnType<typeof vi.fn<() => Promise<LatestRelease>>>;
  let notifyUpdateAvailable: ReturnType<typeof vi.fn<(update: UpdateAvailable) => void>>;
  let warn: ReturnType<typeof vi.fn<(message: string) => void>>;
  let enabled: boolean;
  let skippedVersion: string | undefined;

  const run = () =>
    runScheduledUpdateCheck({
      isEnabled: () => enabled,
      checkForUpdate: () => checkForUpdate({ currentVersion: "2.5.0", requestLatestRelease, skippedVersion }),
      notifyUpdateAvailable,
      warn,
    });

  beforeEach(() => {
    requestLatestRelease = vi.fn(async () => ({ version: "2.6.0", url: releasePageUrl("2.6.0") }));
    notifyUpdateAvailable = vi.fn();
    warn = vi.fn();
    enabled = true;
    skippedVersion = undefined;
  });

  it("offers a newer release", async () => {
    await run();

    expect(notifyUpdateAvailable).toHaveBeenCalledOnce();
    expect(notifyUpdateAvailable).toHaveBeenCalledWith({
      version: "2.6.0",
      currentVersion: "2.5.0",
      url: "https://github.com/Nibamot/ims-scope/releases/tag/v2.6.0",
    });
    expect(warn).not.toHaveBeenCalled();
  });

  it("says nothing when up to date", async () => {
    requestLatestRelease.mockResolvedValue({ version: "2.5.0", url: releasePageUrl("2.5.0") });

    await run();

    expect(notifyUpdateAvailable).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });

  it("says nothing about a skipped version", async () => {
    skippedVersion = "2.6.0";

    await run();

    expect(notifyUpdateAvailable).not.toHaveBeenCalled();
  });

  it("makes no request when automatic checks are turned off", async () => {
    enabled = false;

    await run();

    expect(requestLatestRelease).not.toHaveBeenCalled();
    expect(notifyUpdateAvailable).not.toHaveBeenCalled();
  });

  it.each([
    "Could not reach GitHub: fetch failed",
    "The request timed out",
    "GitHub refused the request (HTTP 403), probably because of its rate limit",
  ])("only logs a warning when the check fails with %j", async (error) => {
    requestLatestRelease.mockRejectedValue(new Error(error));

    await expect(run()).resolves.toBeUndefined();

    expect(notifyUpdateAvailable).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(`[UPDATE-CHECK]: could not check for a newer release: ${error}`);
  });
});
