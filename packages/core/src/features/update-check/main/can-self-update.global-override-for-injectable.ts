/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { getGlobalOverride } from "@nibamot/test-utils";
import canSelfUpdateInjectable from "./can-self-update.injectable";

// Tests run unpackaged, like a development build, so nothing updates itself unless a test says so.
export default getGlobalOverride(canSelfUpdateInjectable, () => async () => false);
