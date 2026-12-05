/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { makeAutoObservable, runInAction } from "mobx";
import {
  buildSetImagePatch,
  changedImages,
  classifyImageRollout,
  containerBaselines,
  containerImageKey,
  imageError,
  isSetImageKind,
  listContainerImages,
} from "../common/set-image";

import type { KubeObject } from "@nibamot/kube-object";

import type { V1Pod, V1PodSpec } from "@kubernetes/client-node";

import type { ContainerBaseline, ContainerImage, SetImageKind } from "../common/set-image";

export interface SetImageTarget {
  kind: SetImageKind;
  name: string;
  namespace: string;
  spec: Partial<V1PodSpec> | undefined;
}

export interface PodOwner {
  /** The controller of the pod, as `Kind name`, whatever its kind. */
  label: string;
  /** The workload whose pod template Set image can change instead, when the controller is one. */
  target?: SetImageTarget;
}

export interface SetImageDialogDependencies {
  findOwner: (pod: KubeObject) => Promise<PodOwner | undefined>;
  patch: (target: SetImageTarget, patch: object) => Promise<void>;
  readPod: (namespace: string, name: string) => Promise<V1Pod | undefined>;
  wait: (ms: number) => Promise<void>;
  notifySuccess: (message: string) => void;
}

export type SetImageScope = "owner" | "pod";

export const rolloutTimeoutMs = 60_000;
export const rolloutPollMs = 1000;

/** The spec with the given images set, the way the patch sets them. */
function withImages(spec: Partial<V1PodSpec> | undefined, changes: ContainerImage[]): Partial<V1PodSpec> | undefined {
  if (!spec) return spec;

  const apply = (containers: V1PodSpec["containers"] | undefined, init: boolean) =>
    containers?.map((container) => {
      const change = changes.find(({ name, init: isInit }) => name === container.name && isInit === init);

      return change ? { ...container, image: change.image } : container;
    });

  return { ...spec, containers: apply(spec.containers, false) ?? [], initContainers: apply(spec.initContainers, true) };
}

const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : typeof error === "string" ? error : JSON.stringify(error);

export class SetImageDialogState {
  /** The object Set image was opened on. */
  object: KubeObject | undefined = undefined;
  podTarget: SetImageTarget | undefined = undefined;
  owner: PodOwner | undefined = undefined;
  findingOwner = false;
  scope: SetImageScope = "pod";
  images: Record<string, string> = {};
  applying = false;
  waiting = false;
  status: string | undefined = undefined;
  private session = 0;

  constructor(private readonly dependencies: SetImageDialogDependencies) {
    makeAutoObservable<this, "dependencies" | "session">(
      this,
      { dependencies: false, session: false },
      { autoBind: true },
    );
  }

  open(object: KubeObject) {
    const kind = object.kind;

    if (!isSetImageKind(kind)) return;

    const session = ++this.session;
    const spec = object.spec as { template?: { spec?: Partial<V1PodSpec> } } & Partial<V1PodSpec>;
    const target: SetImageTarget = {
      kind,
      name: object.getName(),
      namespace: object.getNs() ?? "",
      spec: kind === "Pod" ? spec : spec?.template?.spec,
    };

    this.object = object;
    this.images = {};
    this.status = undefined;
    this.applying = false;
    this.waiting = false;
    this.owner = undefined;

    if (kind !== "Pod") {
      this.podTarget = undefined;
      this.owner = { label: "", target };
      this.scope = "owner";

      return;
    }

    this.podTarget = target;
    this.scope = "pod";
    this.findingOwner = true;

    this.dependencies
      .findOwner(object)
      .catch(() => undefined)
      .then((owner) => {
        if (session !== this.session) return;

        runInAction(() => {
          this.owner = owner;
          this.findingOwner = false;

          // The owner is what a change should normally go to: the pod alone loses it on its next replacement.
          if (owner?.target && !Object.keys(this.images).length) this.scope = "owner";
        });
      });
  }

  close() {
    this.session++;
    this.object = undefined;
  }

  get isOpen() {
    return Boolean(this.object);
  }

  get target(): SetImageTarget | undefined {
    return this.scope === "owner" ? this.owner?.target : this.podTarget;
  }

  get inPlace() {
    return this.target?.kind === "Pod";
  }

  get containers(): ContainerImage[] {
    return listContainerImages(this.target?.spec, { inPlace: this.inPlace });
  }

  imageOf(container: ContainerImage) {
    return this.images[containerImageKey(container)] ?? container.image;
  }

  setImage(container: ContainerImage, image: string) {
    this.images[containerImageKey(container)] = image;
    this.status = undefined;
  }

  setScope(scope: SetImageScope) {
    if (scope === this.scope) return;
    this.scope = scope;
    this.images = {};
    this.status = undefined;
  }

  get changes() {
    return changedImages(this.containers, this.images);
  }

  /** Why the images cannot be applied as they are, or `undefined` when they can. */
  get error(): string | undefined {
    for (const change of this.changes) {
      const error = imageError(change.image);

      if (error) return `${change.name}: ${error}`;
    }

    return undefined;
  }

  get canApply() {
    return Boolean(this.target) && this.changes.length > 0 && !this.error && !this.applying;
  }

  async apply(): Promise<void> {
    const target = this.target;
    const changes = this.changes;

    if (!target || !this.canApply) return;

    const session = this.session;
    const { patch, readPod, notifySuccess } = this.dependencies;
    const what = changes.map(({ name, image }) => `${name} to ${image}`).join(", ");

    this.applying = true;
    this.status = undefined;

    try {
      const before = target.kind === "Pod" ? await readPod(target.namespace, target.name) : undefined;

      await patch(target, buildSetImagePatch(target.kind, changes));

      // The object now has these images, so going back to the earlier one counts as a change.
      runInAction(() => {
        const updated = { ...target, spec: withImages(target.spec, changes) };

        if (this.scope === "pod") this.podTarget = updated;
        else if (this.owner) this.owner = { ...this.owner, target: updated };
        this.images = {};
      });

      if (target.kind !== "Pod") {
        notifySuccess(`Rolling out ${target.kind} ${target.name} with ${what}.`);
        if (session === this.session) this.close();

        return;
      }

      const outcome = await this.waitForPod(target, changes, containerBaselines(before), session);

      if (session !== this.session) return;

      if (outcome === "done") {
        notifySuccess(`Pod ${target.name} runs ${what}.`);
        this.close();
      } else {
        runInAction(() => {
          this.status = outcome;
        });
      }
    } catch (error) {
      if (session === this.session) {
        runInAction(() => {
          this.status = `Could not set the image: ${errorMessage(error)}`;
        });
      }
    } finally {
      runInAction(() => {
        this.applying = false;
        this.waiting = false;
      });
    }
  }

  /** "done", or what to tell about a container that did not come up with its new image. */
  private async waitForPod(
    target: SetImageTarget,
    changes: ContainerImage[],
    before: Record<string, ContainerBaseline>,
    session: number,
  ): Promise<string> {
    const { readPod, wait } = this.dependencies;

    runInAction(() => {
      this.waiting = true;
    });

    for (let waited = 0; waited <= rolloutTimeoutMs; waited += rolloutPollMs) {
      if (session !== this.session) return "done";

      const pod = await readPod(target.namespace, target.name);
      const outcome = pod && classifyImageRollout(pod, changes, before);

      if (outcome?.state === "done") return "done";

      if (outcome?.state === "failed") {
        return `The new image did not start (${outcome.reason}). The container stays down until it gets an image that it can run.`;
      }

      await wait(rolloutPollMs);
    }

    return `The pod still does not run the new image after ${rolloutTimeoutMs / 1000} seconds. Its status in the details shows why.`;
  }
}
