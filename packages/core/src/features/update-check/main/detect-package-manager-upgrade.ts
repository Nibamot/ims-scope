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
  /** The names in a directory; none when it cannot be read. */
  readDirectory: (path: string) => Promise<string[]>;
  /** The path with every symbolic link resolved; `undefined` when it does not exist. */
  realPath: (path: string) => Promise<string | undefined>;
}

// Where Homebrew keeps the record of an installed cask, on Apple silicon and on Intel.
const caskroomDirectories = ["/opt/homebrew/Caskroom/ims-scope", "/usr/local/Caskroom/ims-scope"];
// The .deb registers the package with dpkg and adds the APT repository of the releases.
const dpkgFileList = "/var/lib/dpkg/info/ims-scope.list";
const aptSourcesFile = "/etc/apt/sources.list.d/ims-scope.sources";

/**
 * Whether Homebrew installed the app bundle at `bundle`. For every installed
 * version, the Caskroom holds a symbolic link named after the app that points
 * to where Homebrew put it (`/Applications` unless `--appdir` said otherwise),
 * so the running bundle is Homebrew's only when one of those links resolves to
 * it. A copy of the app elsewhere, installed from the DMG, is not.
 */
const isHomebrewBundle = async (
  bundle: string,
  productName: string,
  { readDirectory, realPath }: Pick<DetectPackageManagerUpgradeDependencies, "readDirectory" | "realPath">,
) => {
  const running = (await realPath(bundle)) ?? bundle;

  for (const caskroom of caskroomDirectories) {
    const versions = (await readDirectory(caskroom)).filter((name) => !name.startsWith("."));

    for (const version of versions) {
      if ((await realPath(`${caskroom}/${version}/${productName}.app`)) === running) {
        return true;
      }
    }
  }

  return false;
};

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
  readDirectory,
  realPath,
}: DetectPackageManagerUpgradeDependencies): Promise<PackageManagerUpgrade | undefined> => {
  if (platform === "darwin") {
    const marker = `/${productName}.app/`;
    const end = execPath.indexOf(marker);

    if (end === -1) {
      return undefined;
    }

    const bundle = execPath.slice(0, end + marker.length - 1);

    return (await isHomebrewBundle(bundle, productName, { readDirectory, realPath })) ? homebrewUpgrade : undefined;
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
