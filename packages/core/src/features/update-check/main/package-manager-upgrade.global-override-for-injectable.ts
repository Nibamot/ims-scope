/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { getGlobalOverride } from "@nibamot/test-utils";
import packageManagerUpgradeInjectable from "./package-manager-upgrade.injectable";

export default getGlobalOverride(packageManagerUpgradeInjectable, () => async () => undefined);
