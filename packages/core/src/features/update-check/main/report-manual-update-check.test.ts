/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { aptUpgrade } from "../common/package-manager-upgrade";
import { releasePageUrl } from "../common/release";
import { reportManualUpdateCheck } from "./report-manual-update-check";

import type { UpdateCheckResult } from "../common/check-for-update";
import type { ReportManualUpdateCheckDependencies, UpdateMessageBox } from "./report-manual-update-check";

const release = { version: "2.6.0", url: releasePageUrl("2.6.0") };

describe("reportManualUpdateCheck", () => {
  let showMessageBox: ReturnType<typeof vi.fn<(box: UpdateMessageBox) => Promise<{ response: number }>>>;
  let openLinkInBrowser: ReturnType<typeof vi.fn<(url: string) => Promise<void>>>;
  let skipVersion: ReturnType<typeof vi.fn<(version: string) => void>>;
  let writeToClipboard: ReturnType<typeof vi.fn<(text: string) => void>>;
  let dependencies: ReportManualUpdateCheckDependencies;

  const clickButton = (label: string) =>
    showMessageBox.mockImplementation(async (box) => ({ response: box.buttons.indexOf(label) }));

  beforeEach(() => {
    showMessageBox = vi.fn(async () => ({ response: 0 }));
    openLinkInBrowser = vi.fn(async () => {});
    skipVersion = vi.fn();
    writeToClipboard = vi.fn();
    dependencies = {
      productName: "IMS-Scope",
      showMessageBox,
      openLinkInBrowser,
      skipVersion,
      upgrade: undefined,
      writeToClipboard,
      installUpdate: undefined,
    };
  });

  it("reports that the app is up to date", async () => {
    await reportManualUpdateCheck({ status: "up-to-date", currentVersion: "2.6.0", release }, dependencies);

    expect(showMessageBox).toHaveBeenCalledWith(
      expect.objectContaining({ message: "You're up to date", detail: "IMS-Scope 2.6.0 is the latest version." }),
    );
  });

  it("reports an error", async () => {
    await reportManualUpdateCheck(
      { status: "failed", currentVersion: "2.5.0", error: "The request timed out" },
      dependencies,
    );

    expect(showMessageBox).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "error",
        message: "Could not check for updates",
        detail: "The request timed out",
      }),
    );
  });

  describe.each<UpdateCheckResult["status"]>(["update-available", "skipped"])("given the result is %s", (status) => {
    const result = { status, currentVersion: "2.5.0", release } as UpdateCheckResult;

    it("offers the release", async () => {
      await reportManualUpdateCheck(result, dependencies);

      expect(showMessageBox).toHaveBeenCalledWith(
        expect.objectContaining({
          message: "IMS-Scope 2.6.0 is available (you have 2.5.0)",
          buttons: ["Download", "Release notes", "Skip this version", "Close"],
          cancelId: 3,
        }),
      );
    });

    it.each(["Download", "Release notes"])("%s opens the release page", async (label) => {
      clickButton(label);

      await reportManualUpdateCheck(result, dependencies);

      expect(openLinkInBrowser).toHaveBeenCalledWith("https://github.com/Nibamot/ims-scope/releases/tag/v2.6.0");
      expect(skipVersion).not.toHaveBeenCalled();
    });

    it("Skip this version stores the version", async () => {
      clickButton("Skip this version");

      await reportManualUpdateCheck(result, dependencies);

      expect(skipVersion).toHaveBeenCalledWith("2.6.0");
      expect(openLinkInBrowser).not.toHaveBeenCalled();
    });

    it("Close does nothing", async () => {
      clickButton("Close");

      await reportManualUpdateCheck(result, dependencies);

      expect(skipVersion).not.toHaveBeenCalled();
      expect(openLinkInBrowser).not.toHaveBeenCalled();
    });
  });
  describe("given a package manager owns the install", () => {
    beforeEach(() => {
      dependencies.upgrade = aptUpgrade;
    });

    it("offers to copy the command instead of a download", async () => {
      await reportManualUpdateCheck({ status: "update-available", currentVersion: "2.5.0", release }, dependencies);

      expect(showMessageBox).toHaveBeenCalledWith(
        expect.objectContaining({
          detail:
            "You installed IMS-Scope with APT. Update it by running this in a terminal:\n\n" +
            "sudo apt update && sudo apt install --only-upgrade ims-scope",
          buttons: ["Copy command", "Release notes", "Skip this version", "Close"],
          cancelId: 3,
        }),
      );
    });

    it("still says that the version was skipped", async () => {
      await reportManualUpdateCheck({ status: "skipped", currentVersion: "2.5.0", release }, dependencies);

      expect(showMessageBox).toHaveBeenCalledWith(
        expect.objectContaining({
          detail: expect.stringMatching(/^You chose to skip this version.*\n\nYou installed IMS-Scope with APT/s),
        }),
      );
    });

    it("Copy command puts the command in the clipboard", async () => {
      clickButton("Copy command");

      await reportManualUpdateCheck({ status: "update-available", currentVersion: "2.5.0", release }, dependencies);

      expect(writeToClipboard).toHaveBeenCalledWith("sudo apt update && sudo apt install --only-upgrade ims-scope");
      expect(openLinkInBrowser).not.toHaveBeenCalled();
    });

    it("Release notes opens the release page", async () => {
      clickButton("Release notes");

      await reportManualUpdateCheck({ status: "update-available", currentVersion: "2.5.0", release }, dependencies);

      expect(openLinkInBrowser).toHaveBeenCalledWith("https://github.com/Nibamot/ims-scope/releases/tag/v2.6.0");
      expect(writeToClipboard).not.toHaveBeenCalled();
    });
  });
  it("offers to update when the app can install the update itself", async () => {
    const installUpdate = vi.fn();

    clickButton("Update");
    await reportManualUpdateCheck(
      { status: "update-available", currentVersion: "2.5.0", release },
      { ...dependencies, installUpdate },
    );

    expect(showMessageBox).toHaveBeenCalledWith(
      expect.objectContaining({
        buttons: ["Update", "Release notes", "Skip this version", "Close"],
        detail:
          "IMS-Scope downloads it in the background and installs it when you quit, or when you choose to restart.",
      }),
    );
    expect(installUpdate).toHaveBeenCalledOnce();
    expect(openLinkInBrowser).not.toHaveBeenCalled();
  });
});
