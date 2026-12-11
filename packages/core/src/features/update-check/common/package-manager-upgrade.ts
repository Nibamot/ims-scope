/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

/**
 * How to update an install that a package manager owns. Such an install is
 * updated with its package manager, not by downloading from the release page.
 */
export interface PackageManagerUpgrade {
  packageManager: "Homebrew" | "APT";
  command: string;
}

export const homebrewUpgrade: PackageManagerUpgrade = {
  packageManager: "Homebrew",
  command: "brew upgrade --cask nibamot/ims-scope/ims-scope",
};

export const aptUpgrade: PackageManagerUpgrade = {
  packageManager: "APT",
  command: "sudo apt update && sudo apt install --only-upgrade ims-scope",
};
