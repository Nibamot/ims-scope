/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { getInjectable } from "@ogre-tools/injectable";
import userPreferencesStateInjectable from "../../user-preferences/common/state.injectable";
import { buildVersionInitializable } from "../../vars/build-version/common/token";
import { checkForUpdate } from "../common/check-for-update";
import { createRequestLatestRelease } from "./request-latest-release";
import updateCheckFetchInjectable from "./update-check-fetch.injectable";

import type { UpdateCheckResult } from "../common/check-for-update";

export type CheckForUpdateNow = () => Promise<UpdateCheckResult>;

const checkForUpdateInjectable = getInjectable({
  id: "check-for-update",
  instantiate: (di): CheckForUpdateNow => {
    const userPreferencesState = di.inject(userPreferencesStateInjectable);
    const requestLatestRelease = createRequestLatestRelease((url, init) =>
      di.inject(updateCheckFetchInjectable)(url, init),
    );

    return () =>
      checkForUpdate({
        currentVersion: di.inject(buildVersionInitializable.stateToken),
        requestLatestRelease,
        skippedVersion: userPreferencesState.skippedUpdateVersion,
      });
  },
});

export default checkForUpdateInjectable;
