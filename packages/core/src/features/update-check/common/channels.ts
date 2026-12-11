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
}

export const updateAvailableChannel: MessageChannel<UpdateAvailable> = {
  id: "update-check-update-available",
};
