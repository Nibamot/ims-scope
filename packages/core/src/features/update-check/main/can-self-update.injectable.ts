/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { constants } from "node:fs";
import { access } from "node:fs/promises";
import process from "node:process";
import { loggerInjectionToken } from "@nibamot/logger";
import { getInjectable } from "@ogre-tools/injectable";
import productNameInjectable from "../../../common/vars/product-name.injectable";
import electronAppInjectable from "../../../main/electron-app/electron-app.injectable";
import { detectSelfUpdate } from "./detect-self-update";
import packageManagerUpgradeInjectable from "./package-manager-upgrade.injectable";

export type CanSelfUpdate = () => Promise<boolean>;

const reachable = (path: string, mode?: number) =>
  access(path, mode).then(
    () => true,
    () => false,
  );

/**
 * Whether this install can download and install its own updates, looked up once: it cannot
 * change while the app runs.
 */
const canSelfUpdateInjectable = getInjectable({
  id: "can-self-update",
  instantiate: (di): CanSelfUpdate => {
    const productName = di.inject(productNameInjectable);
    const app = di.inject(electronAppInjectable);
    const getPackageManagerUpgrade = di.inject(packageManagerUpgradeInjectable);
    const logger = di.inject(loggerInjectionToken);
    let detected: Promise<boolean> | undefined;

    return () =>
      (detected ??= getPackageManagerUpgrade()
        .then(
          async (upgrade) =>
            !upgrade &&
            detectSelfUpdate({
              platform: process.platform,
              execPath: process.execPath,
              env: process.env,
              productName,
              isPackaged: app.isPackaged,
              pathExists: (path) => reachable(path),
              canWrite: (path) => reachable(path, constants.W_OK),
            }),
        )
        .catch((error) => {
          logger.warn(`[UPDATE-CHECK]: could not tell whether the app can update itself: ${String(error)}`);

          return false;
        }));
  },
  causesSideEffects: true,
});

export default canSelfUpdateInjectable;
