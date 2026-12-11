/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { getGlobalOverride } from "@nibamot/test-utils";
import writeToClipboardInjectable from "./write-to-clipboard.injectable";

export default getGlobalOverride(writeToClipboardInjectable, () => () => {});
