/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { loggerInjectionToken } from "@nibamot/logger";
import { getInjectable } from "@ogre-tools/injectable";
import { runInAction } from "mobx";
import openLinkInBrowserInjectable from "../../../common/utils/open-link-in-browser.injectable";
import isMacInjectable from "../../../common/vars/is-mac.injectable";
import productNameInjectable from "../../../common/vars/product-name.injectable";
import electronDialogInjectable from "../../../main/electron-app/features/electron-dialog.injectable";
import applicationMenuItemInjectionToken from "../../application-menu/main/menu-items/application-menu-item-injection-token";
import userPreferencesStateInjectable from "../../user-preferences/common/state.injectable";
import checkForUpdateInjectable from "./check-for-update.injectable";
import packageManagerUpgradeInjectable from "./package-manager-upgrade.injectable";
import { reportManualUpdateCheck } from "./report-manual-update-check";
import writeToClipboardInjectable from "./write-to-clipboard.injectable";

const checkForUpdatesMenuItemInjectable = getInjectable({
  id: "check-for-updates-menu-item",

  instantiate: (di) => {
    const isMac = di.inject(isMacInjectable);
    const logger = di.inject(loggerInjectionToken);

    return {
      kind: "clickable-menu-item" as const,
      id: "check-for-updates",
      // Next to "About" on both platforms.
      parentId: isMac ? "mac" : "help",
      orderNumber: isMac ? 20 : 45,
      label: "Check for Updates…",

      // Works whether or not automatic checks are turned on.
      onClick: () => {
        const checkForUpdate = di.inject(checkForUpdateInjectable);
        const dialog = di.inject(electronDialogInjectable);
        const userPreferencesState = di.inject(userPreferencesStateInjectable);
        const getPackageManagerUpgrade = di.inject(packageManagerUpgradeInjectable);

        void Promise.all([checkForUpdate(), getPackageManagerUpgrade()])
          .then(([result, upgrade]) =>
            reportManualUpdateCheck(result, {
              productName: di.inject(productNameInjectable),
              showMessageBox: (box) => dialog.showMessageBox(box),
              openLinkInBrowser: di.inject(openLinkInBrowserInjectable),
              skipVersion: (version) =>
                runInAction(() => {
                  userPreferencesState.skippedUpdateVersion = version;
                }),
              upgrade,
              writeToClipboard: di.inject(writeToClipboardInjectable),
            }),
          )
          .catch((error) => logger.error(`[UPDATE-CHECK]: the manual check failed: ${String(error)}`));
      },
    };
  },

  injectionToken: applicationMenuItemInjectionToken,
});

export default checkForUpdatesMenuItemInjectable;
