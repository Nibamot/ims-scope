/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { loggerInjectionToken } from "@nibamot/logger";
import { getMessageChannelListenerInjectable, sendMessageToChannelInjectionToken } from "@nibamot/messaging";
import { showInfoNotificationInjectable } from "@nibamot/notifications";
import openLinkInBrowserInjectable from "../../../common/utils/open-link-in-browser.injectable";
import productNameInjectable from "../../../common/vars/product-name.injectable";
import currentlyInClusterFrameInjectable from "../../../renderer/routes/currently-in-cluster-frame.injectable";
import { restartToUpdateChannel, updateDownloadedChannel } from "../common/channels";
import { UpdateDownloadedNotification } from "./update-downloaded-notification";

const updateDownloadedListenerInjectable = getMessageChannelListenerInjectable({
  id: "show-update-downloaded-notification",
  channel: updateDownloadedChannel,
  getHandler: (di) => {
    const currentlyInClusterFrame = di.inject(currentlyInClusterFrameInjectable);
    const showInfoNotification = di.inject(showInfoNotificationInjectable);
    const openLinkInBrowser = di.inject(openLinkInBrowserInjectable);
    const sendMessageToChannel = di.inject(sendMessageToChannelInjectionToken);
    const productName = di.inject(productNameInjectable);
    const logger = di.inject(loggerInjectionToken);

    return (update) => {
      // Main sends to every frame; only the main window shows it, not each cluster view.
      if (currentlyInClusterFrame) {
        return;
      }

      const remove = showInfoNotification(
        <UpdateDownloadedNotification
          productName={productName}
          update={update}
          onRestart={() => {
            remove();
            sendMessageToChannel(restartToUpdateChannel);
          }}
          onReleaseNotes={() =>
            void openLinkInBrowser(update.url).catch((error) =>
              logger.warn(`[UPDATE-CHECK]: could not open ${update.url}: ${String(error)}`),
            )
          }
          onDismiss={() => remove()}
        />,
        // The same id as the offer, so this replaces it rather than stacking under it
        { id: "update-available", timeout: 0 },
      );
    };
  },
});

export default updateDownloadedListenerInjectable;
