/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { loggerInjectionToken } from "@nibamot/logger";
import { sendMessageToChannelInjectionToken } from "@nibamot/messaging";
import { getInjectable } from "@ogre-tools/injectable";
import { reaction } from "mobx";
import { afterRootFrameIsReadyInjectionToken } from "../../../main/start-main-application/runnable-tokens/phases";
import userPreferencesStateInjectable from "../../user-preferences/common/state.injectable";
import { updateAvailableChannel } from "../common/channels";
import checkForUpdateInjectable from "./check-for-update.injectable";
import packageManagerUpgradeInjectable from "./package-manager-upgrade.injectable";
import repeatUpdateCheckInjectable from "./repeat-update-check.injectable";
import {
  runScheduledUpdateCheck,
  shouldCheckAfterPreferenceChange,
  updateCheckIntervalMs,
} from "./scheduled-update-check";

/**
 * Checks once the main window has rendered, then every 24 hours, and right away
 * when the user turns automatic checks back on or clears the skipped version.
 * Nothing here is awaited, so the check never holds up start-up.
 */
const startScheduledUpdateCheckInjectable = getInjectable({
  id: "start-scheduled-update-check",
  instantiate: (di) => {
    let started = false;

    return {
      run: () => {
        // The root frame reports that it is ready again after a reload.
        if (started) {
          return;
        }

        started = true;

        const userPreferencesState = di.inject(userPreferencesStateInjectable);
        const checkForUpdate = di.inject(checkForUpdateInjectable);
        const getPackageManagerUpgrade = di.inject(packageManagerUpgradeInjectable);
        const sendMessageToChannel = di.inject(sendMessageToChannelInjectionToken);
        const logger = di.inject(loggerInjectionToken);
        const repeatUpdateCheck = di.inject(repeatUpdateCheckInjectable);

        const check = () =>
          runScheduledUpdateCheck({
            isEnabled: () => userPreferencesState.checkForUpdates,
            checkForUpdate,
            getPackageManagerUpgrade,
            notifyUpdateAvailable: (update) => sendMessageToChannel(updateAvailableChannel, update),
            warn: (message) => logger.warn(message),
          }).catch((error) => logger.warn(`[UPDATE-CHECK]: the check failed unexpectedly: ${String(error)}`));

        void check();
        repeatUpdateCheck(() => void check(), updateCheckIntervalMs);

        // Lives as long as the app, like the daily check.
        reaction(
          () => ({
            enabled: userPreferencesState.checkForUpdates,
            skippedVersion: userPreferencesState.skippedUpdateVersion,
          }),
          (current, previous) => {
            if (shouldCheckAfterPreferenceChange(current, previous)) {
              void check();
            }
          },
          { equals: (a, b) => a.enabled === b.enabled && a.skippedVersion === b.skippedVersion },
        );
      },
    };
  },
  injectionToken: afterRootFrameIsReadyInjectionToken,
});

export default startScheduledUpdateCheckInjectable;
