/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { loggerInjectionToken } from "@nibamot/logger";
import { sendMessageToChannelInjectionToken } from "@nibamot/messaging";
import { getInjectable } from "@ogre-tools/injectable";
import { updateAvailableChannel, updateDownloadedChannel, updateInstallFailedChannel } from "../common/channels";
import appUpdaterInjectable from "./app-updater.injectable";
import { createSelfUpdater } from "./self-updater";

const selfUpdaterInjectable = getInjectable({
  id: "self-updater",
  instantiate: (di) => {
    const appUpdater = di.inject(appUpdaterInjectable);
    const sendMessageToChannel = di.inject(sendMessageToChannelInjectionToken);
    const logger = di.inject(loggerInjectionToken);

    return createSelfUpdater({
      download: () => appUpdater.download(),
      notifyDownloaded: (update) => sendMessageToChannel(updateDownloadedChannel, update),
      notifyFailed: (failure) => sendMessageToChannel(updateInstallFailedChannel, failure),
      notifyUpdateAvailable: (update) => sendMessageToChannel(updateAvailableChannel, update),
      warn: (message) => logger.warn(message),
    });
  },
});

export default selfUpdaterInjectable;
