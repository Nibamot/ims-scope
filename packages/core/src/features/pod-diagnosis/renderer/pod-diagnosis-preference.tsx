/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { withInjectables } from "@ogre-tools/injectable-react";
import { observer } from "mobx-react";
import { SubTitle } from "../../../renderer/components/layout/sub-title";
import { Switch } from "../../../renderer/components/switch";
import userPreferencesStateInjectable from "../../user-preferences/common/state.injectable";

import type { UserPreferencesState } from "../../user-preferences/common/state.injectable";

interface Dependencies {
  state: UserPreferencesState;
}

const NonInjectedPodDiagnosisPreference = observer(({ state }: Dependencies) => (
  <section id="pod-diagnosis">
    <h2>Pod diagnosis</h2>
    <SubTitle title="Diagnosis in pod details" />
    <Switch
      checked={state.showPodDiagnosis}
      onChange={() => (state.showPodDiagnosis = !state.showPodDiagnosis)}
      data-testid="show-pod-diagnosis-switch"
    >
      Explain why a pod is failing at the top of its details
    </Switch>
    <div className="hint">
      Shows the likely cause of a failing pod from its status and Warning events, with the last lines its crashed
      container wrote. Reading those lines asks the cluster for the container&apos;s logs.
    </div>
  </section>
));

export const PodDiagnosisPreference = withInjectables<Dependencies>(NonInjectedPodDiagnosisPreference, {
  getProps: (di) => ({
    state: di.inject(userPreferencesStateInjectable),
  }),
});
