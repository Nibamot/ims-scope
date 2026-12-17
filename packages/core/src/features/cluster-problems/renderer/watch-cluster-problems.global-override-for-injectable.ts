/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { getGlobalOverride } from "@nibamot/test-utils";
import watchClusterProblemsInjectable from "./watch-cluster-problems.injectable";

export default getGlobalOverride(watchClusterProblemsInjectable, () => () => () => {});
