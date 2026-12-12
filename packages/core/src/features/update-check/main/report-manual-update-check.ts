/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import type { UpdateCheckResult } from "../common/check-for-update";
import type { PackageManagerUpgrade } from "../common/package-manager-upgrade";

export interface UpdateMessageBox {
  type: "info" | "error";
  title: string;
  message: string;
  detail: string;
  buttons: string[];
  defaultId: number;
  cancelId: number;
}

export interface ReportManualUpdateCheckDependencies {
  productName: string;
  showMessageBox: (box: UpdateMessageBox) => Promise<{ response: number }>;
  openLinkInBrowser: (url: string) => Promise<void>;
  skipVersion: (version: string) => void;
  /** Set when a package manager owns the install and should do the update. */
  upgrade: PackageManagerUpgrade | undefined;
  writeToClipboard: (text: string) => void;
  /** Set when the app can install the update itself: downloads it in the background. */
  installUpdate: (() => void) | undefined;
}

const downloadButtons = ["Download", "Release notes", "Skip this version", "Close"] as const;
const packageManagerButtons = ["Copy command", "Release notes", "Skip this version", "Close"] as const;
const installButtons = ["Update", "Release notes", "Skip this version", "Close"] as const;

/**
 * Shows the outcome of a check the user asked for. Unlike the automatic check it
 * reports every outcome, including "up to date" and failures, and it offers a
 * release even when the user skipped it before.
 */
export const reportManualUpdateCheck = async (
  result: UpdateCheckResult,
  {
    productName,
    showMessageBox,
    openLinkInBrowser,
    skipVersion,
    upgrade,
    writeToClipboard,
    installUpdate,
  }: ReportManualUpdateCheckDependencies,
): Promise<void> => {
  const title = "Check for Updates";

  if (result.status === "failed") {
    await showMessageBox({
      type: "error",
      title,
      message: "Could not check for updates",
      detail: result.error,
      buttons: ["Close"],
      defaultId: 0,
      cancelId: 0,
    });

    return;
  }

  if (result.status === "up-to-date") {
    await showMessageBox({
      type: "info",
      title,
      message: "You're up to date",
      detail: `${productName} ${result.currentVersion} is the latest version.`,
      buttons: ["Close"],
      defaultId: 0,
      cancelId: 0,
    });

    return;
  }

  const { release, currentVersion } = result;
  const buttons: readonly string[] = upgrade ? packageManagerButtons : installUpdate ? installButtons : downloadButtons;
  const skippedNote = "You chose to skip this version, so it is not offered automatically.";
  const howToUpdate = upgrade
    ? `You installed ${productName} with ${upgrade.packageManager}. Update it by running this in a terminal:\n\n${upgrade.command}`
    : installUpdate
      ? `${productName} downloads it in the background and installs it when you quit, or when you choose to restart.`
      : "Download it from the release page and install it as you did this version.";
  const { response } = await showMessageBox({
    type: "info",
    title,
    message: `${productName} ${release.version} is available (you have ${currentVersion})`,
    detail: result.status === "skipped" ? `${skippedNote}\n\n${howToUpdate}` : howToUpdate,
    buttons: [...buttons],
    defaultId: 0,
    cancelId: buttons.indexOf("Close"),
  });

  switch (buttons[response]) {
    case "Copy command":
      if (upgrade) {
        writeToClipboard(upgrade.command);
      }
      break;
    case "Update":
      installUpdate?.();
      break;
    case "Download":
    case "Release notes":
      await openLinkInBrowser(release.url);
      break;
    case "Skip this version":
      skipVersion(release.version);
      break;
  }
};
