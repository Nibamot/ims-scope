/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { requestFromChannelInjectionToken } from "@nibamot/messaging";
import { getInjectable } from "@ogre-tools/injectable";
import { parseCertificatesChannel } from "../common/channel";

import type { ParseCertificatesResult } from "../common/certificate";

export type RequestParseCertificates = (pem: string) => Promise<ParseCertificatesResult>;

const requestParseCertificatesInjectable = getInjectable({
  id: "request-parse-certificates",
  instantiate: (di): RequestParseCertificates => {
    const requestFromChannel = di.inject(requestFromChannelInjectionToken);

    return (pem) => requestFromChannel(parseCertificatesChannel, pem);
  },
});

export default requestParseCertificatesInjectable;
