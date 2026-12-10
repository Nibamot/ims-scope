/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import type { UpdateCheckResult } from "../common/check-for-update";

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
}

const updateButtons = ["Download", "Release notes", "Skip this version", "Close"] as const;

/**
 * Shows the outcome of a check the user asked for. Unlike the automatic check it
 * reports every outcome, including "up to date" and failures, and it offers a
 * release even when the user skipped it before.
 */
export const reportManualUpdateCheck = async (
  result: UpdateCheckResult,
  { productName, showMessageBox, openLinkInBrowser, skipVersion }: ReportManualUpdateCheckDependencies,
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
  const { response } = await showMessageBox({
    type: "info",
    title,
    message: `${productName} ${release.version} is available (you have ${currentVersion})`,
    detail:
      result.status === "skipped"
        ? "You chose to skip this version, so it is not offered automatically."
        : "Download it from the release page and install it as you did this version.",
    buttons: [...updateButtons],
    defaultId: 0,
    cancelId: updateButtons.indexOf("Close"),
  });

  switch (updateButtons[response]) {
    case "Download":
    case "Release notes":
      await openLinkInBrowser(release.url);
      break;
    case "Skip this version":
      skipVersion(release.version);
      break;
  }
};
