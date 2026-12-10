/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { getGlobalOverride } from "@nibamot/test-utils";
import updateCheckFetchInjectable from "./update-check-fetch.injectable";

export default getGlobalOverride(updateCheckFetchInjectable, () => async () => {
  throw new Error("Tried to check for updates without overriding the fetch in a test");
});
