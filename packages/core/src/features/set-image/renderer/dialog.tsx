/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { withInjectables } from "@ogre-tools/injectable-react";
import { observer } from "mobx-react";
import { Dialog } from "../../../renderer/components/dialog";
import { Input } from "../../../renderer/components/input";
import { Radio, RadioGroup } from "../../../renderer/components/radio";
import { Wizard, WizardStep } from "../../../renderer/components/wizard";
import { containerImageKey } from "../common/set-image";
import setImageDialogStateInjectable from "./dialog-state.injectable";

import type { SetImageDialogState, SetImageScope } from "./dialog-state";

const Scope = observer(({ state }: { state: SetImageDialogState }) => {
  if (!state.podTarget) return null;
  if (state.findingOwner) return <p>Looking for the controller of the pod…</p>;

  const { owner } = state;

  if (!owner) return null;

  if (!owner.target) {
    return (
      <p data-testid="set-image-owner-note">
        This pod belongs to {owner.label}, which Set image cannot change. The pod that replaces this one gets the image
        from {owner.label} again.
      </p>
    );
  }

  return (
    <RadioGroup<SetImageScope>
      className="flex flex-col gap-2"
      value={state.scope}
      onChange={state.setScope}
      disabled={state.applying}
    >
      <Radio
        value="owner"
        label={
          <span>
            <b>{owner.label}</b> (recommended): rolls out new pods with the image, which stays for every pod it creates.
          </span>
        }
      />
      <Radio
        value="pod"
        label={
          <span>
            <b>Only this pod</b>: restarts the container in place. The pod that replaces this one gets the image from{" "}
            {owner.label} again.
          </span>
        }
      />
    </RadioGroup>
  );
});

export const SetImageDialogContent = observer(({ state }: { state: SetImageDialogState }) => {
  const object = state.object;

  return (
    <Wizard
      header={
        <h5>
          Set image of {object?.kind} {object?.getName()}
        </h5>
      }
      done={state.close}
    >
      <WizardStep
        contentClass="flex flex-col gap-4"
        nextLabel="Set image"
        next={state.apply}
        disabledNext={!state.canApply}
      >
        <Scope state={state} />
        {state.containers.map((container) => {
          const id = `set-image-${containerImageKey(container).replace(":", "-")}`;

          return (
            <div key={containerImageKey(container)} className="flex flex-col gap-1">
              <label htmlFor={id}>
                {container.name}
                {container.init && " (init container)"}
              </label>
              <Input
                id={id}
                aria-label={`Image of ${container.name}`}
                value={state.imageOf(container)}
                disabled={state.applying}
                onChange={(value) => state.setImage(container, value)}
              />
            </div>
          );
        })}
        <p>
          {state.inPlace
            ? "The kubelet restarts the container with the new image. If the image cannot be pulled, the container stays down until it gets one that can."
            : "Changes the pod template, like kubectl set image, so the workload replaces its pods as its update strategy says. Its rollout history keeps the previous image."}
        </p>
        {state.waiting && <p role="status">Waiting for the container to start with the new image…</p>}
        {(state.error || state.status) && (
          <p role="alert" className="text-[var(--colorError)]">
            {state.error || state.status}
          </p>
        )}
      </WizardStep>
    </Wizard>
  );
});

export const SetImageDialog = withInjectables<{ state: SetImageDialogState }>(
  observer(({ state }) => (
    <Dialog isOpen={state.isOpen} close={state.close}>
      {state.isOpen && <SetImageDialogContent state={state} />}
    </Dialog>
  )),
  {
    getProps: (di, props) => ({ ...props, state: di.inject(setImageDialogStateInjectable) }),
  },
);
