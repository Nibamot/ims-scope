/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { getRequestChannel } from "@nibamot/messaging";

import type { ParseCertificatesResult } from "./certificate";

/**
 * Parses the certificates of a PEM bundle in the main process, which has the
 * X.509 parser of Node; the renderer has none.
 */
export const parseCertificatesChannel = getRequestChannel<string, ParseCertificatesResult>("parse-certificates");
