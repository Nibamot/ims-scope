/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import type { MessageChannel } from "@nibamot/messaging";

export interface UpdateAvailable {
  version: string;
  currentVersion: string;
  url: string;
}

export const updateAvailableChannel: MessageChannel<UpdateAvailable> = {
  id: "update-check-update-available",
};
