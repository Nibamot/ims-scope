/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { getGlobalOverride } from "@nibamot/test-utils";
import repeatUpdateCheckInjectable from "./repeat-update-check.injectable";

// Tests get no 24-hour timer: a pending interval would keep fake timers busy forever.
export default getGlobalOverride(repeatUpdateCheckInjectable, () => () => {});
