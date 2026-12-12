/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import path from "node:path";

export interface DetectSelfUpdateDependencies {
  platform: string;
  /** The path of the running executable. */
  execPath: string;
  env: Partial<Record<string, string>>;
  productName: string;
  /** False for a development build, which has nothing to update. */
  isPackaged: boolean;
  pathExists: (path: string) => Promise<boolean>;
  /** Whether the user can write to the path, so the update can replace it. */
  canWrite: (path: string) => Promise<boolean>;
}

/**
 * Whether the running install can download and install its own updates: the macOS app the user
 * copied from the DMG, the Linux AppImage, and the Windows NSIS install. Everything else (a
 * package manager's install, the macOS PKG that installs as root, the Windows MSI or portable
 * executable, a DEB or RPM, a development build) keeps sending the user to the release page.
 * Call it only after ruling out a package manager, which owns its install even when it is
 * writable.
 */
export const detectSelfUpdate = async ({
  platform,
  execPath,
  env,
  productName,
  isPackaged,
  pathExists,
  canWrite,
}: DetectSelfUpdateDependencies): Promise<boolean> => {
  if (!isPackaged) {
    return false;
  }

  if (platform === "darwin") {
    const bundleEnd = execPath.indexOf(`/${productName}.app/`);

    if (bundleEnd === -1) {
      return false;
    }

    const bundle = execPath.slice(0, bundleEnd + `/${productName}.app`.length);

    // Run straight from the mounted DMG, or from a quarantined copy macOS moved aside
    if (bundle.startsWith("/Volumes/") || bundle.includes("/AppTranslocation/")) {
      return false;
    }

    // The update replaces the whole bundle, so both it and its folder have to be the user's
    const [bundleWritable, folderWritable] = await Promise.all([canWrite(bundle), canWrite(path.dirname(bundle))]);

    return bundleWritable && folderWritable;
  }

  if (platform === "linux") {
    const appImage = env.APPIMAGE;

    return Boolean(appImage) && (await canWrite(path.dirname(appImage as string)));
  }

  if (platform === "win32") {
    if (env.PORTABLE_EXECUTABLE_DIR) {
      return false;
    }

    // Only the NSIS installer leaves its uninstaller next to the app; the MSI does not
    return pathExists(path.win32.join(path.win32.dirname(execPath), `Uninstall ${productName}.exe`));
  }

  return false;
};
