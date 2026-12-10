/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Copyright (c) OpenLens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { loggerInjectionToken } from "@nibamot/logger";
import { getInjectable } from "@ogre-tools/injectable";
import openLinkInBrowserInjectable from "../../../../../../common/utils/open-link-in-browser.injectable";
import appNameInjectable from "../../../../../../common/vars/app-name.injectable";
import applicationCopyrightInjectable from "../../../../../../common/vars/application-copyright.injectable";
import extensionApiVersionInjectable from "../../../../../../common/vars/extension-api-version.injectable";
import isWindowsInjectable from "../../../../../../common/vars/is-windows.injectable";
import productNameInjectable from "../../../../../../common/vars/product-name.injectable";
import showMessagePopupInjectable from "../../../../../../main/electron-app/features/show-message-popup.injectable";
import checkForUpdateInjectable from "../../../../../update-check/main/check-for-update.injectable";
import { buildVersionInitializable } from "../../../../../vars/build-version/common/token";

const showAboutInjectable = getInjectable({
  id: "show-about",

  instantiate: (di) => {
    const buildVersion = di.inject(buildVersionInitializable.stateToken);
    const extensionApiVersion = di.inject(extensionApiVersionInjectable);
    const showMessagePopup = di.inject(showMessagePopupInjectable);
    const isWindows = di.inject(isWindowsInjectable);
    const appName = di.inject(appNameInjectable);
    const productName = di.inject(productNameInjectable);
    const applicationCopyright = di.inject(applicationCopyrightInjectable);
    const openLinkInBrowser = di.inject(openLinkInBrowserInjectable);
    const logger = di.inject(loggerInjectionToken);
    const checkForUpdate = di.inject(checkForUpdateInjectable);

    return async () => {
      let releaseUrl: string | undefined;

      const appInfo = [
        `${appName}: ${buildVersion}`,
        `Extension API: ${extensionApiVersion}`,
        `Electron: ${process.versions.electron}`,
        `Chrome: ${process.versions.chrome}`,
        `Node: ${process.versions.node}`,
        `Platform: ${process.platform}`,
        `Architecture: ${process.arch}`,
        applicationCopyright,
      ];

      const buttons = ["Close"];

      const result = await checkForUpdate();

      if (result.status === "update-available" || result.status === "skipped") {
        releaseUrl = result.release.url;
        appInfo.push("", `Latest version: ${result.release.version}`);
        buttons.push("Open Release Notes");
      } else if (result.status === "failed") {
        logger.warn(`[SHOW-ABOUT]: Failed to check latest version: ${result.error}`);
      }

      const returnValue = await showMessagePopup(
        `${isWindows ? " ".repeat(2) : ""}${appName}`,
        productName,
        appInfo.join("\r\n"),
        {
          type: releaseUrl ? "question" : "info",
          buttons,
        },
      );

      if (releaseUrl && returnValue.response === 1) {
        await openLinkInBrowser(releaseUrl);
      }
    };
  },
});

export default showAboutInjectable;
