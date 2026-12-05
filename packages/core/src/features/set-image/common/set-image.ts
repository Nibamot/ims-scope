/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import type { V1Pod, V1PodSpec } from "@kubernetes/client-node";

/** The kinds whose images Set image changes: a pod in place, or the pod template of a workload. */
export const setImageKinds = ["Pod", "Deployment", "StatefulSet", "DaemonSet"] as const;
export type SetImageKind = (typeof setImageKinds)[number];

export const isSetImageKind = (kind: string | undefined): kind is SetImageKind =>
  (setImageKinds as readonly string[]).includes(kind ?? "");

export interface ContainerImage {
  name: string;
  image: string;
  init: boolean;
}

export const containerImageKey = ({ name, init }: Pick<ContainerImage, "name" | "init">) =>
  init ? `init:${name}` : name;

/**
 * The containers whose image can be changed. A running pod only takes a new image for its regular
 * containers: its init containers have already run and would not run again, so they are left out.
 */
export function listContainerImages(spec: Partial<V1PodSpec> | undefined, { inPlace }: { inPlace: boolean }) {
  const images: ContainerImage[] = [];

  if (!inPlace) {
    for (const { name, image } of spec?.initContainers ?? []) {
      images.push({ name, image: image ?? "", init: true });
    }
  }

  for (const { name, image } of spec?.containers ?? []) {
    images.push({ name, image: image ?? "", init: false });
  }

  return images;
}

/** The containers whose image was edited, with the new image, trimmed. */
export function changedImages(current: ContainerImage[], edited: Record<string, string>): ContainerImage[] {
  return current.flatMap((container) => {
    const image = edited[containerImageKey(container)]?.trim();

    return image !== undefined && image !== container.image ? [{ ...container, image }] : [];
  });
}

/** Why an image cannot be used, or `undefined` when it can. */
export function imageError(image: string): string | undefined {
  const trimmed = image.trim();

  if (!trimmed) return "An image is required.";
  if (/\s/.test(trimmed)) return "An image cannot contain spaces.";

  return undefined;
}

/**
 * A strategic merge patch that sets the given images. Containers are merged by name, so the
 * other containers and every other field of the changed ones stay as they are.
 */
export function buildSetImagePatch(kind: SetImageKind, changes: ContainerImage[]) {
  const podSpec: {
    containers?: { name: string; image: string }[];
    initContainers?: { name: string; image: string }[];
  } = {};
  const containers = changes.filter(({ init }) => !init).map(({ name, image }) => ({ name, image }));
  const initContainers = changes.filter(({ init }) => init).map(({ name, image }) => ({ name, image }));

  if (containers.length) podSpec.containers = containers;
  if (initContainers.length) podSpec.initContainers = initContainers;

  return kind === "Pod" ? { spec: podSpec } : { spec: { template: { spec: podSpec } } };
}

/**
 * The reference as Docker resolves it, so that `nginx` and `docker.io/library/nginx:latest`,
 * which the kubelet may report for it, compare equal.
 */
export function normalizeImage(image: string): string {
  let ref = image.trim();
  const digestAt = ref.indexOf("@");
  const name = digestAt === -1 ? ref : ref.slice(0, digestAt);
  const lastSlash = name.lastIndexOf("/");
  const hasTag = name.slice(lastSlash + 1).includes(":");

  if (digestAt === -1 && !hasTag) ref = `${ref}:latest`;

  const firstPart = ref.split("/")[0];
  const hasRegistry =
    ref.includes("/") && (firstPart.includes(".") || firstPart.includes(":") || firstPart === "localhost");

  if (!hasRegistry) ref = ref.includes("/") ? `docker.io/${ref}` : `docker.io/library/${ref}`;

  return ref;
}

const imagePullFailures = new Set([
  "ErrImagePull",
  "ImagePullBackOff",
  "InvalidImageName",
  "ErrImageNeverPull",
  "CreateContainerError",
  "CreateContainerConfigError",
]);

export type ImageRolloutState = { state: "done" } | { state: "failed"; reason: string } | undefined;

/** What a container reported before its image was changed. */
export interface ContainerBaseline {
  restartCount: number;
  /** Why it was waiting, as `reason: message`, if it was. */
  waiting?: string;
}

const describeWaiting = (waiting: { reason?: string; message?: string } | undefined) =>
  waiting?.reason ? `${waiting.reason}${waiting.message ? `: ${waiting.message}` : ""}` : undefined;

/** Each container's restart count and waiting reason, to compare the pod with after a change. */
export function containerBaselines(pod: V1Pod | undefined): Record<string, ContainerBaseline> {
  return Object.fromEntries(
    (pod?.status?.containerStatuses ?? []).map(({ name, restartCount, state }) => [
      name,
      { restartCount, waiting: describeWaiting(state?.waiting) },
    ]),
  );
}

/**
 * Whether the containers of a pod changed in place run their new image yet. `before` holds what
 * each container reported before the change: the kubelet restarts a container to change its image,
 * and the image it then reports may be spelled differently from the one asked for. A pull error
 * that was already there before the change, from an earlier image, is not counted, since the status
 * goes on naming the image that last ran. `undefined` while the kubelet is still at it.
 */
export function classifyImageRollout(
  pod: V1Pod,
  changes: ContainerImage[],
  before: Record<string, ContainerBaseline>,
): ImageRolloutState {
  const statuses = pod.status?.containerStatuses ?? [];
  let pending = false;

  for (const change of changes) {
    const status = statuses.find(({ name }) => name === change.name);
    const waiting = status?.state?.waiting;
    const waitingNow = describeWaiting(waiting);

    if (waiting?.reason && imagePullFailures.has(waiting.reason) && waitingNow !== before[change.name]?.waiting) {
      return { state: "failed", reason: `${change.name}: ${waitingNow}` };
    }

    const restarted = (status?.restartCount ?? 0) > (before[change.name]?.restartCount ?? 0);
    const runsNewImage = status ? normalizeImage(status.image) === normalizeImage(change.image) : false;

    if (!status?.state?.running || !(restarted || runsNewImage)) pending = true;
  }

  return pending ? undefined : { state: "done" };
}

export interface OwnerReference {
  kind: string;
  name: string;
  controller?: boolean;
}

/** The reference to the controller of an object, if one manages it. */
export function controllerOf(refs: OwnerReference[] | undefined): OwnerReference | undefined {
  return refs?.find(({ controller }) => controller) ?? refs?.[0];
}
