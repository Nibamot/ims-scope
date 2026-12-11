/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { aptUpgrade, homebrewUpgrade } from "../common/package-manager-upgrade";

import type { PackageManagerUpgrade } from "../common/package-manager-upgrade";

export interface DetectPackageManagerUpgradeDependencies {
  platform: string;
  /** The path of the running executable. */
  execPath: string;
  productName: string;
  pathExists: (path: string) => Promise<boolean>;
}

// Where Homebrew keeps the record of an installed cask, on Apple silicon and on Intel.
const caskroomDirectories = ["/opt/homebrew/Caskroom/ims-scope", "/usr/local/Caskroom/ims-scope"];
// The .deb registers the package with dpkg and adds the APT repository of the releases.
const dpkgFileList = "/var/lib/dpkg/info/ims-scope.list";
const aptSourcesFile = "/etc/apt/sources.list.d/ims-scope.sources";

/**
 * Says which package manager owns the running install, if any. The running
 * executable has to be the one the package manager installed, so a DMG, an
 * AppImage or a development build next to a packaged install is not mistaken
 * for it.
 */
export const detectPackageManagerUpgrade = async ({
  platform,
  execPath,
  productName,
  pathExists,
}: DetectPackageManagerUpgradeDependencies): Promise<PackageManagerUpgrade | undefined> => {
  if (platform === "darwin") {
    if (!execPath.includes(`/${productName}.app/`)) {
      return undefined;
    }

    const casks = await Promise.all(caskroomDirectories.map(pathExists));

    return casks.some(Boolean) ? homebrewUpgrade : undefined;
  }

  if (platform === "linux") {
    if (!execPath.startsWith(`/opt/${productName}/`)) {
      return undefined;
    }

    const [installedWithDpkg, hasAptSource] = await Promise.all([pathExists(dpkgFileList), pathExists(aptSourcesFile)]);

    return installedWithDpkg && hasAptSource ? aptUpgrade : undefined;
  }

  return undefined;
};
