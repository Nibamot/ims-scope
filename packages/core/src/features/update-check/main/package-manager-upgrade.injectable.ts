/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { access, readdir, realpath } from "node:fs/promises";
import process from "node:process";
import { loggerInjectionToken } from "@nibamot/logger";
import { getInjectable } from "@ogre-tools/injectable";
import productNameInjectable from "../../../common/vars/product-name.injectable";
import { detectPackageManagerUpgrade } from "./detect-package-manager-upgrade";

import type { PackageManagerUpgrade } from "../common/package-manager-upgrade";

export type GetPackageManagerUpgrade = () => Promise<PackageManagerUpgrade | undefined>;

/**
 * The package manager that owns this install, looked up on every call: the
 * user can install or remove the Homebrew cask or the .deb while the app runs,
 * and the lookup is a few file system calls made only when checking for
 * updates.
 */
const packageManagerUpgradeInjectable = getInjectable({
  id: "package-manager-upgrade",
  instantiate: (di): GetPackageManagerUpgrade => {
    const productName = di.inject(productNameInjectable);
    const logger = di.inject(loggerInjectionToken);
    return () =>
      detectPackageManagerUpgrade({
        platform: process.platform,
        execPath: process.execPath,
        productName,
        pathExists: (path) =>
          access(path).then(
            () => true,
            () => false,
          ),
        readDirectory: (path) => readdir(path).catch(() => []),
        realPath: (path) => realpath(path).catch(() => undefined),
      }).catch((error) => {
        logger.warn(`[UPDATE-CHECK]: could not tell how the app was installed: ${String(error)}`);

        return undefined;
      });
  },
  causesSideEffects: true,
});

export default packageManagerUpgradeInjectable;
