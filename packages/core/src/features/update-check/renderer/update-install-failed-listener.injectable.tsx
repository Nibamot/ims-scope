/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { loggerInjectionToken } from "@nibamot/logger";
import { getMessageChannelListenerInjectable } from "@nibamot/messaging";
import { showErrorNotificationInjectable } from "@nibamot/notifications";
import openLinkInBrowserInjectable from "../../../common/utils/open-link-in-browser.injectable";
import productNameInjectable from "../../../common/vars/product-name.injectable";
import currentlyInClusterFrameInjectable from "../../../renderer/routes/currently-in-cluster-frame.injectable";
import { updateInstallFailedChannel } from "../common/channels";
import { UpdateInstallFailedNotification } from "./update-install-failed-notification";

const updateInstallFailedListenerInjectable = getMessageChannelListenerInjectable({
  id: "show-update-install-failed-notification",
  channel: updateInstallFailedChannel,
  getHandler: (di) => {
    const currentlyInClusterFrame = di.inject(currentlyInClusterFrameInjectable);
    const showErrorNotification = di.inject(showErrorNotificationInjectable);
    const openLinkInBrowser = di.inject(openLinkInBrowserInjectable);
    const productName = di.inject(productNameInjectable);
    const logger = di.inject(loggerInjectionToken);

    return (failure) => {
      // Main sends to every frame; only the main window shows it, not each cluster view.
      if (currentlyInClusterFrame) {
        return;
      }

      const remove = showErrorNotification(
        <UpdateInstallFailedNotification
          productName={productName}
          failure={failure}
          onDownload={() => {
            remove();
            void openLinkInBrowser(failure.url).catch((error) =>
              logger.warn(`[UPDATE-CHECK]: could not open ${failure.url}: ${String(error)}`),
            );
          }}
          onDismiss={() => remove()}
        />,
        { id: "update-available", timeout: 0 },
      );
    };
  },
});

export default updateInstallFailedListenerInjectable;
