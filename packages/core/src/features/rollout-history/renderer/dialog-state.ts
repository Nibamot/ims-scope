/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { makeAutoObservable, runInAction } from "mobx";
import { buildRollbackPatch, diffLines, isRolloutHistoryKind, templateYaml } from "../common/rollout-history";

import type { KubeObject } from "@nibamot/kube-object";

import type { DiffLine, Revision, RolloutHistoryKind } from "../common/rollout-history";

export interface RolloutWorkload {
  kind: RolloutHistoryKind;
  name: string;
  namespace: string;
  uid: string;
  annotations: Record<string, string>;
  paused: boolean;
  revisionHistoryLimit: number | undefined;
}

export interface RolloutHistoryDependencies {
  listRevisions: (workload: RolloutWorkload) => Promise<Revision[]>;
  patch: (workload: RolloutWorkload, rollback: ReturnType<typeof buildRollbackPatch>) => Promise<void>;
  notifySuccess: (message: string) => void;
}

const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : typeof error === "string" ? error : JSON.stringify(error);

export class RolloutHistoryDialogState {
  workload: RolloutWorkload | undefined = undefined;
  revisions: Revision[] = [];
  loading = false;
  selected: number | undefined = undefined;
  rollingBack = false;
  error: string | undefined = undefined;
  private session = 0;

  constructor(private readonly dependencies: RolloutHistoryDependencies) {
    makeAutoObservable<this, "dependencies" | "session">(
      this,
      { dependencies: false, session: false },
      { autoBind: true },
    );
  }

  open(object: KubeObject) {
    const kind = object.kind;

    if (!isRolloutHistoryKind(kind)) return;

    const spec = (object.spec ?? {}) as { paused?: boolean; revisionHistoryLimit?: number };
    const workload: RolloutWorkload = {
      kind,
      name: object.getName(),
      namespace: object.getNs() ?? "",
      uid: object.getId(),
      annotations: Object.fromEntries(
        Object.entries(object.metadata.annotations ?? {}).filter(
          (entry): entry is [string, string] => entry[1] !== undefined,
        ),
      ),
      paused: Boolean(spec.paused),
      revisionHistoryLimit: spec.revisionHistoryLimit,
    };
    const session = ++this.session;

    this.workload = workload;
    this.revisions = [];
    this.selected = undefined;
    this.error = undefined;
    this.rollingBack = false;
    this.loading = true;

    this.dependencies
      .listRevisions(workload)
      .then(
        (revisions) => {
          if (session !== this.session) return;
          runInAction(() => {
            this.revisions = revisions;
            // The one before the current is what a rollback normally goes to, as with `kubectl rollout undo`.
            this.selected = revisions[1]?.revision ?? revisions[0]?.revision;
          });
        },
        (error) => {
          if (session !== this.session) return;
          runInAction(() => {
            this.error = `Could not read the rollout history: ${errorMessage(error)}`;
          });
        },
      )
      .finally(() => {
        if (session !== this.session) return;
        runInAction(() => {
          this.loading = false;
        });
      });
  }

  close() {
    this.session++;
    this.workload = undefined;
  }

  get isOpen() {
    return Boolean(this.workload);
  }

  /** The revision the workload runs now: the newest, since a rollback renumbers the one it restores. */
  get current(): Revision | undefined {
    return this.revisions[0];
  }

  get selectedRevision(): Revision | undefined {
    return this.revisions.find(({ revision }) => revision === this.selected);
  }

  select(revision: number) {
    this.selected = revision;
    this.error = undefined;
  }

  /** How the current template would change by rolling back to the selected revision. */
  get diff(): DiffLine[] {
    const { current, selectedRevision } = this;

    if (!current || !selectedRevision || current === selectedRevision) return [];

    return diffLines(templateYaml(current.template), templateYaml(selectedRevision.template));
  }

  get selectedIsCurrent() {
    return this.selectedRevision !== undefined && this.selectedRevision === this.current;
  }

  /** Why the selected revision cannot be rolled back to, or `undefined` when it can. */
  get blocker(): string | undefined {
    if (!this.selectedRevision) return undefined;
    if (this.selectedIsCurrent) return `Revision ${this.selectedRevision.revision} is the one running now.`;
    if (this.workload?.paused) {
      return `${this.workload.kind} ${this.workload.name} is paused. Resume it first: a paused rollout does not roll back.`;
    }
    if (!this.diff.some(({ type }) => type !== "same")) {
      return `Revision ${this.selectedRevision.revision} has the same pod template as the current one.`;
    }

    return undefined;
  }

  get canRollBack() {
    return Boolean(this.selectedRevision) && !this.blocker && !this.loading && !this.rollingBack;
  }

  async rollBack(): Promise<void> {
    const { workload, selectedRevision } = this;

    if (!workload || !selectedRevision || !this.canRollBack) return;

    const session = this.session;

    this.rollingBack = true;
    this.error = undefined;

    try {
      await this.dependencies.patch(workload, buildRollbackPatch(selectedRevision, workload.annotations));
      this.dependencies.notifySuccess(
        `Rolling back ${workload.kind} ${workload.name} to revision ${selectedRevision.revision}.`,
      );
      if (session === this.session) this.close();
    } catch (error) {
      if (session === this.session) {
        runInAction(() => {
          this.error = `Could not roll back: ${errorMessage(error)}`;
        });
      }
    } finally {
      runInAction(() => {
        this.rollingBack = false;
      });
    }
  }
}
