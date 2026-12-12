/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { Button } from "@nibamot/button";
import { withInjectables } from "@ogre-tools/injectable-react";
import { runInAction } from "mobx";
import { observer } from "mobx-react";
import { SubTitle } from "../../../renderer/components/layout/sub-title";
import { Switch } from "../../../renderer/components/switch";
import userPreferencesStateInjectable from "../../user-preferences/common/state.injectable";

import type { UserPreferencesState } from "../../user-preferences/common/state.injectable";

interface Dependencies {
  state: UserPreferencesState;
}

const NonInjectedUpdatesPreference = observer(({ state }: Dependencies) => (
  <section id="updates">
    <SubTitle title="Updates" />
    <Switch
      checked={state.checkForUpdates}
      onChange={() =>
        runInAction(() => {
          state.checkForUpdates = !state.checkForUpdates;
        })
      }
    >
      Check for updates automatically
    </Switch>
    <div className="mt-2">
      <Switch
        checked={state.installUpdatesAutomatically}
        disabled={!state.checkForUpdates}
        onChange={() =>
          runInAction(() => {
            state.installUpdatesAutomatically = !state.installUpdatesAutomatically;
          })
        }
        data-testid="install-updates-automatically-switch"
      >
        Download and install updates automatically
      </Switch>
    </div>
    <small className="hint">
      Updates install when you quit. An install from Homebrew, APT, an RPM, the macOS PKG, or the Windows MSI or
      portable executable is updated the way it was installed instead.
    </small>
    {state.skippedUpdateVersion && (
      <div className="flex items-center gap-2 mt-2" data-testid="skipped-update-version">
        <small className="hint">You skipped version {state.skippedUpdateVersion}.</small>
        <Button
          plain
          label="Clear"
          onClick={() =>
            runInAction(() => {
              state.skippedUpdateVersion = undefined;
            })
          }
        />
      </div>
    )}
  </section>
));

export const UpdatesPreference = withInjectables<Dependencies>(NonInjectedUpdatesPreference, {
  getProps: (di) => ({
    state: di.inject(userPreferencesStateInjectable),
  }),
});
