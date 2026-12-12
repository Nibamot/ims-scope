/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { getMessageChannelListenerInjectable } from "@nibamot/messaging";
import { installUpdateChannel } from "../common/channels";
import canSelfUpdateInjectable from "./can-self-update.injectable";
import selfUpdaterInjectable from "./self-updater.injectable";

const installUpdateListenerInjectable = getMessageChannelListenerInjectable({
  id: "install-update",
  channel: installUpdateChannel,
  getHandler: (di) => {
    const selfUpdater = di.inject(selfUpdaterInjectable);
    const canSelfUpdate = di.inject(canSelfUpdateInjectable);

    // The window only offers this when main said it can, but main decides
    return (update) =>
      void canSelfUpdate().then((can) => (can ? selfUpdater.install(update, { userInitiated: true }) : undefined));
  },
});

export default installUpdateListenerInjectable;
