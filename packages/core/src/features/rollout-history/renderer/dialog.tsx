/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { withInjectables } from "@ogre-tools/injectable-react";
import { observer } from "mobx-react";
import { Dialog } from "../../../renderer/components/dialog";
import { ReactiveDuration } from "../../../renderer/components/duration";
import { Radio, RadioGroup } from "../../../renderer/components/radio";
import { Wizard, WizardStep } from "../../../renderer/components/wizard";
import { diffHunks, templateImages } from "../common/rollout-history";
import rolloutHistoryDialogStateInjectable from "./dialog-state.injectable";

import type { Revision } from "../common/rollout-history";
import type { RolloutHistoryDialogState } from "./dialog-state";

const RevisionLabel = ({ revision, current }: { revision: Revision; current: boolean }) => (
  <span className="flex flex-col gap-0.5">
    <span>
      <b>Revision {revision.revision}</b>
      {current && " (current)"}
      {revision.createdAt && (
        <>
          {", "}
          <ReactiveDuration timestamp={revision.createdAt} /> ago
        </>
      )}
      {revision.replicas !== undefined && `, ${revision.replicas} ${revision.replicas === 1 ? "pod" : "pods"}`}
    </span>
    {templateImages(revision.template).map(({ name, image, init }) => (
      <span key={`${init}:${name}`} className="text-[var(--textColorTertiary)] break-all">
        {name}
        {init && " (init)"}: {image}
      </span>
    ))}
    {revision.changeCause && <span className="italic break-all">{revision.changeCause}</span>}
  </span>
);

const Diff = observer(({ state }: { state: RolloutHistoryDialogState }) => {
  const { current, selectedRevision, diff } = state;

  if (!current || !selectedRevision || state.selectedIsCurrent || !diff.some(({ type }) => type !== "same")) {
    return null;
  }

  return (
    <div className="flex flex-col gap-1">
      <span>
        Changes from revision {current.revision} to revision {selectedRevision.revision}:
      </span>
      <pre
        data-testid="rollout-history-diff"
        className="m-0 max-h-72 overflow-auto rounded border border-[var(--borderFaintColor)] p-2 text-xs font-[family-name:var(--font-monospace)]"
      >
        {diffHunks(diff).map((line, index) =>
          line === undefined ? (
            <div key={index} className="text-[var(--textColorDimmed)]">
              …
            </div>
          ) : (
            <div
              key={index}
              className={
                line.type === "added"
                  ? "text-[var(--colorSuccess)]"
                  : line.type === "removed"
                    ? "text-[var(--colorError)]"
                    : undefined
              }
            >
              {line.type === "added" ? "+ " : line.type === "removed" ? "- " : "  "}
              {line.text}
            </div>
          ),
        )}
      </pre>
    </div>
  );
});

export const RolloutHistoryDialogContent = observer(({ state }: { state: RolloutHistoryDialogState }) => {
  const { workload, revisions, current } = state;

  return (
    <Wizard
      header={
        <h5>
          Rollout history of {workload?.kind} {workload?.name}
        </h5>
      }
      done={state.close}
    >
      <WizardStep
        contentClass="flex flex-col gap-4"
        nextLabel={state.selectedRevision ? `Roll back to revision ${state.selectedRevision.revision}` : "Roll back"}
        next={state.rollBack}
        disabledNext={!state.canRollBack}
      >
        {state.loading && <p>Reading the revisions…</p>}
        {!state.loading && !revisions.length && !state.error && (
          <p>No revisions found. Kubernetes records one each time the pod template changes.</p>
        )}
        {revisions.length > 0 && (
          <RadioGroup<number>
            className="flex flex-col gap-3"
            value={state.selected}
            onChange={state.select}
            disabled={state.rollingBack}
          >
            {revisions.map((revision) => (
              <Radio
                key={revision.revision}
                value={revision.revision}
                label={<RevisionLabel revision={revision} current={revision === current} />}
              />
            ))}
          </RadioGroup>
        )}
        <Diff state={state} />
        {revisions.length > 0 && (
          <p className="text-[var(--textColorTertiary)]">
            A rollback puts the revision's pod template back, like kubectl rollout undo, and the workload replaces its
            pods as its update strategy says. It comes back as a new revision.
            {workload?.revisionHistoryLimit !== undefined &&
              ` Kubernetes keeps ${workload.revisionHistoryLimit} old revisions of this ${workload.kind}.`}
          </p>
        )}
        {(state.error || state.blocker) && (
          <p role="alert" className="text-[var(--colorError)]">
            {state.error || state.blocker}
          </p>
        )}
      </WizardStep>
    </Wizard>
  );
});

export const RolloutHistoryDialog = withInjectables<{ state: RolloutHistoryDialogState }>(
  observer(({ state }) => (
    <Dialog isOpen={state.isOpen} close={state.close}>
      {state.isOpen && <RolloutHistoryDialogContent state={state} />}
    </Dialog>
  )),
  {
    getProps: (di, props) => ({ ...props, state: di.inject(rolloutHistoryDialogStateInjectable) }),
  },
);
