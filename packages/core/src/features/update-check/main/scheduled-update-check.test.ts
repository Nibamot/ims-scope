/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { checkForUpdate } from "../common/check-for-update";
import { homebrewUpgrade } from "../common/package-manager-upgrade";
import { releasePageUrl } from "../common/release";
import { runScheduledUpdateCheck, shouldCheckAfterPreferenceChange } from "./scheduled-update-check";

import type { UpdateAvailable } from "../common/channels";
import type { PackageManagerUpgrade } from "../common/package-manager-upgrade";
import type { LatestRelease } from "../common/release";

describe("runScheduledUpdateCheck", () => {
  let requestLatestRelease: ReturnType<typeof vi.fn<() => Promise<LatestRelease>>>;
  let notifyUpdateAvailable: ReturnType<typeof vi.fn<(update: UpdateAvailable) => void>>;
  let warn: ReturnType<typeof vi.fn<(message: string) => void>>;
  let getPackageManagerUpgrade: ReturnType<typeof vi.fn<() => Promise<PackageManagerUpgrade | undefined>>>;
  let installUpdate: ReturnType<typeof vi.fn<(update: UpdateAvailable) => void>>;
  let canSelfUpdate: boolean;
  let installAutomatically: boolean;
  let enabled: boolean;
  let skippedVersion: string | undefined;

  const run = () =>
    runScheduledUpdateCheck({
      isEnabled: () => enabled,
      checkForUpdate: () => checkForUpdate({ currentVersion: "2.5.0", requestLatestRelease, skippedVersion }),
      getPackageManagerUpgrade,
      canSelfUpdate: async () => canSelfUpdate,
      installAutomatically: () => installAutomatically,
      installUpdate,
      notifyUpdateAvailable,
      warn,
    });

  beforeEach(() => {
    requestLatestRelease = vi.fn(async () => ({ version: "2.6.0", url: releasePageUrl("2.6.0") }));
    notifyUpdateAvailable = vi.fn();
    warn = vi.fn();
    getPackageManagerUpgrade = vi.fn(async () => undefined);
    installUpdate = vi.fn();
    canSelfUpdate = false;
    installAutomatically = true;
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

  it("tells how to update with the package manager that owns the install", async () => {
    getPackageManagerUpgrade.mockResolvedValue(homebrewUpgrade);

    await run();

    expect(notifyUpdateAvailable).toHaveBeenCalledWith({
      version: "2.6.0",
      currentVersion: "2.5.0",
      url: "https://github.com/Nibamot/ims-scope/releases/tag/v2.6.0",
      upgrade: {
        packageManager: "Homebrew",
        command: "brew update && brew upgrade --cask nibamot/ims-scope/ims-scope",
      },
    });
  });

  it("downloads and installs the update without asking when the app can update itself", async () => {
    canSelfUpdate = true;

    await run();

    expect(installUpdate).toHaveBeenCalledWith({
      version: "2.6.0",
      currentVersion: "2.5.0",
      url: "https://github.com/Nibamot/ims-scope/releases/tag/v2.6.0",
      canInstall: true,
    });
    expect(notifyUpdateAvailable).not.toHaveBeenCalled();
  });

  it("offers to install the update when the user turned automatic installs off", async () => {
    canSelfUpdate = true;
    installAutomatically = false;

    await run();

    expect(installUpdate).not.toHaveBeenCalled();
    expect(notifyUpdateAvailable).toHaveBeenCalledWith(expect.objectContaining({ version: "2.6.0", canInstall: true }));
  });

  it("never installs an update a package manager owns", async () => {
    canSelfUpdate = true;
    getPackageManagerUpgrade.mockResolvedValue(homebrewUpgrade);

    await run();

    expect(installUpdate).not.toHaveBeenCalled();
    expect(notifyUpdateAvailable.mock.calls[0][0]).not.toHaveProperty("canInstall");
  });

  it("downloads nothing for a skipped version", async () => {
    canSelfUpdate = true;
    skippedVersion = "2.6.0";

    await run();

    expect(installUpdate).not.toHaveBeenCalled();
  });

  it("leaves the package manager out of the message when there is none", async () => {
    await run();

    expect(notifyUpdateAvailable.mock.calls[0][0]).not.toHaveProperty("upgrade");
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

describe("shouldCheckAfterPreferenceChange", () => {
  it.each([
    { previous: { enabled: false, skippedVersion: undefined }, current: { enabled: true, skippedVersion: undefined } },
    { previous: { enabled: false, skippedVersion: "2.6.0" }, current: { enabled: true, skippedVersion: "2.6.0" } },
    { previous: { enabled: true, skippedVersion: "2.6.0" }, current: { enabled: true, skippedVersion: undefined } },
  ])("checks when going from $previous to $current", ({ previous, current }) => {
    expect(shouldCheckAfterPreferenceChange(current, previous)).toBe(true);
  });

  it.each([
    { previous: { enabled: true, skippedVersion: undefined }, current: { enabled: false, skippedVersion: undefined } },
    { previous: { enabled: true, skippedVersion: "2.6.0" }, current: { enabled: false, skippedVersion: undefined } },
    { previous: { enabled: true, skippedVersion: undefined }, current: { enabled: true, skippedVersion: "2.6.0" } },
    { previous: { enabled: true, skippedVersion: "2.6.0" }, current: { enabled: true, skippedVersion: "2.6.1" } },
  ])("does not check when going from $previous to $current", ({ previous, current }) => {
    expect(shouldCheckAfterPreferenceChange(current, previous)).toBe(false);
  });
});
