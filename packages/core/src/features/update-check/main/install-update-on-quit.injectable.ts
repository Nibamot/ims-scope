/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { loggerInjectionToken } from "@nibamot/logger";
import { getInjectable } from "@ogre-tools/injectable";
import { onQuitOfBackEndInjectionToken } from "../../../main/start-main-application/runnable-tokens/phases";
import appUpdaterInjectable from "./app-updater.injectable";

/**
 * Installs a downloaded update as the app quits. electron-updater would do this on the app's
 * "quit" event, but the app ends with app.exit() after its own clean-up, which skips it.
 */
const installUpdateOnQuitInjectable = getInjectable({
  id: "install-update-on-quit",
  instantiate: (di) => ({
    run: async () => {
      try {
        await di.inject(appUpdaterInjectable).installOnQuit();
      } catch (error) {
        di.inject(loggerInjectionToken).warn(`[UPDATE-CHECK]: could not install the update: ${String(error)}`);
      }
    },
  }),
  injectionToken: onQuitOfBackEndInjectionToken,
});

export default installUpdateOnQuitInjectable;
