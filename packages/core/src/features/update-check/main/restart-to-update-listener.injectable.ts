/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { getMessageChannelListenerInjectable } from "@nibamot/messaging";
import { restartToUpdateChannel } from "../common/channels";
import appUpdaterInjectable from "./app-updater.injectable";

const restartToUpdateListenerInjectable = getMessageChannelListenerInjectable({
  id: "restart-to-update",
  channel: restartToUpdateChannel,
  getHandler: (di) => {
    const appUpdater = di.inject(appUpdaterInjectable);

    return () => appUpdater.restartToUpdate();
  },
});

export default restartToUpdateListenerInjectable;
