/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { loggerInjectionToken } from "@nibamot/logger";
import { getMessageChannelListenerInjectable, sendMessageToChannelInjectionToken } from "@nibamot/messaging";
import { showInfoNotificationInjectable } from "@nibamot/notifications";
import { runInAction } from "mobx";
import openLinkInBrowserInjectable from "../../../common/utils/open-link-in-browser.injectable";
import productNameInjectable from "../../../common/vars/product-name.injectable";
import currentlyInClusterFrameInjectable from "../../../renderer/routes/currently-in-cluster-frame.injectable";
import userPreferencesStateInjectable from "../../user-preferences/common/state.injectable";
import { installUpdateChannel, updateAvailableChannel } from "../common/channels";
import { UpdateAvailableNotification } from "./update-available-notification";

const updateAvailableListenerInjectable = getMessageChannelListenerInjectable({
  id: "show-update-available-notification",
  channel: updateAvailableChannel,
  getHandler: (di) => {
    const currentlyInClusterFrame = di.inject(currentlyInClusterFrameInjectable);
    const showInfoNotification = di.inject(showInfoNotificationInjectable);
    const openLinkInBrowser = di.inject(openLinkInBrowserInjectable);
    const userPreferencesState = di.inject(userPreferencesStateInjectable);
    const productName = di.inject(productNameInjectable);
    const logger = di.inject(loggerInjectionToken);
    const sendMessageToChannel = di.inject(sendMessageToChannelInjectionToken);

    return (update) => {
      // Main sends to every frame; only the main window shows it, not each cluster view.
      if (currentlyInClusterFrame) {
        return;
      }

      const openReleasePage = () =>
        openLinkInBrowser(update.url).catch((error) =>
          logger.warn(`[UPDATE-CHECK]: could not open ${update.url}: ${String(error)}`),
        );

      const remove = showInfoNotification(
        <UpdateAvailableNotification
          productName={productName}
          update={update}
          onDownload={() => {
            remove();
            void openReleasePage();
          }}
          onInstall={() => {
            remove();
            // Main says when it is ready, or why it could not download it
            sendMessageToChannel(installUpdateChannel, update);
          }}
          onCopyCommand={(command) =>
            navigator.clipboard
              .writeText(command)
              .catch((error) => logger.warn(`[UPDATE-CHECK]: could not copy the update command: ${String(error)}`))
          }
          onReleaseNotes={() => void openReleasePage()}
          onSkip={() => {
            runInAction(() => {
              userPreferencesState.skippedUpdateVersion = update.version;
            });
            remove();
          }}
          onDismiss={() => remove()}
        />,
        { id: "update-available", timeout: 0 },
      );
    };
  },
});

export default updateAvailableListenerInjectable;
