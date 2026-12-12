/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { constants } from "node:fs";
import { access } from "node:fs/promises";
import process from "node:process";
import { loggerInjectionToken } from "@nibamot/logger";
import { getInjectable } from "@ogre-tools/injectable";
import execFileInjectable from "../../../common/fs/exec-file.injectable";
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
 * An app signed with an Apple-issued certificate has a designated requirement anchored at Apple
 * (`anchor apple` or `anchor apple generic`); an ad-hoc signed one only gets a commented-out
 * `# designated => cdhash ...`.
 */
const appleAnchoredRequirement = /^designated => .*\banchor apple\b/m;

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
    const execFile = di.inject(execFileInjectable);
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
              hasAppleSignature: async (bundle) => {
                const result = await execFile("/usr/bin/codesign", ["--display", "--requirements", "-", bundle]);

                if (!result.callWasSuccessful) {
                  logger.warn(`[UPDATE-CHECK]: could not read the app's code signature: ${result.error.message}`);

                  return false;
                }

                const signed = appleAnchoredRequirement.test(result.response);

                if (!signed) {
                  logger.info("[UPDATE-CHECK]: the app has no Developer ID signature, so it cannot update itself");
                }

                return signed;
              },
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
