/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { getRequestChannelListenerInjectable } from "@nibamot/messaging";
import { parseCertificatesChannel } from "../common/channel";
import { parseCertificates } from "./parse-certificates";

const parseCertificatesChannelListenerInjectable = getRequestChannelListenerInjectable({
  id: "parse-certificates-channel-listener",
  channel: parseCertificatesChannel,
  getHandler: () => parseCertificates,
});

export default parseCertificatesChannelListenerInjectable;
