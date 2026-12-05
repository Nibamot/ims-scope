/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { Deployment, Pod } from "@nibamot/kube-object";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { rolloutPollMs, rolloutTimeoutMs, SetImageDialogState } from "./dialog-state";

import type { V1ContainerState, V1Pod } from "@kubernetes/client-node";

import type { PodOwner, SetImageDialogDependencies } from "./dialog-state";

const podSpec = {
  initContainers: [{ name: "migrate", image: "app:1" }],
  containers: [{ name: "app", image: "app:1" }],
};

const testPod = () =>
  new Pod({
    apiVersion: "v1",
    kind: "Pod",
    metadata: {
      uid: "pod-uid",
      name: "web-abc",
      namespace: "team",
      resourceVersion: "1",
      selfLink: "/api/v1/namespaces/team/pods/web-abc",
      ownerReferences: [{ apiVersion: "apps/v1", kind: "ReplicaSet", name: "web-123", uid: "rs", controller: true }],
    },
    spec: podSpec,
  });

const testDeployment = () =>
  new Deployment({
    apiVersion: "apps/v1",
    kind: "Deployment",
    metadata: {
      uid: "dep-uid",
      name: "web",
      namespace: "team",
      resourceVersion: "1",
      selfLink: "/apis/apps/v1/namespaces/team/deployments/web",
    },
    spec: { template: { spec: podSpec } },
  } as ConstructorParameters<typeof Deployment>[0]);

const podStatus = (state: V1ContainerState, restartCount = 0, image = "app:1"): V1Pod => ({
  status: { containerStatuses: [{ name: "app", image, imageID: "", ready: false, restartCount, state }] },
});

const deploymentOwner: PodOwner = {
  label: "Deployment web",
  target: { kind: "Deployment", name: "web", namespace: "team", spec: podSpec },
};

describe("set image dialog", () => {
  let dependencies: { [K in keyof SetImageDialogDependencies]: ReturnType<typeof vi.fn> };
  let state: SetImageDialogState;

  const opened = async (object: Pod | Deployment) => {
    state.open(object);
    await vi.waitFor(() => expect(state.findingOwner).toBe(false));
  };

  beforeEach(() => {
    dependencies = {
      findOwner: vi.fn().mockResolvedValue(deploymentOwner),
      patch: vi.fn().mockResolvedValue(undefined),
      readPod: vi.fn().mockResolvedValue(podStatus({ running: {} })),
      wait: vi.fn().mockResolvedValue(undefined),
      notifySuccess: vi.fn(),
    };
    state = new SetImageDialogState(dependencies as unknown as SetImageDialogDependencies);
  });

  it("rolls out a workload's new image through its pod template", async () => {
    await opened(testDeployment());
    expect(state.containers.map(({ name }) => name)).toEqual(["migrate", "app"]);

    state.setImage(state.containers[1], "app:2");
    await state.apply();

    expect(dependencies.patch).toHaveBeenCalledWith(deploymentOwner.target, {
      spec: { template: { spec: { containers: [{ name: "app", image: "app:2" }] } } },
    });
    expect(dependencies.notifySuccess).toHaveBeenCalledWith("Rolling out Deployment web with app to app:2.");
    expect(state.isOpen).toBe(false);
  });

  it("offers the owner of a pod first, and the pod itself as the other choice", async () => {
    await opened(testPod());
    expect(state.scope).toBe("owner");
    expect(state.target).toEqual(deploymentOwner.target);

    state.setScope("pod");
    expect(state.target?.kind).toBe("Pod");
    expect(state.containers.map(({ name }) => name)).toEqual(["app"]);
  });

  it("changes only the pod when it has no workload to change", async () => {
    dependencies.findOwner.mockResolvedValue({ label: "Job nightly" });
    await opened(testPod());

    expect(state.scope).toBe("pod");
    expect(state.owner?.label).toBe("Job nightly");
  });

  it("cannot apply without a change, or with an invalid image", async () => {
    await opened(testDeployment());
    expect(state.canApply).toBe(false);

    state.setImage(state.containers[1], "app 2");
    expect(state.error).toBe("app: An image cannot contain spaces.");
    expect(state.canApply).toBe(false);
  });

  it("changes a pod in place and waits until the container runs the new image", async () => {
    await opened(testPod());
    state.setScope("pod");
    state.setImage(state.containers[0], "app:2");
    dependencies.readPod
      .mockResolvedValueOnce(podStatus({ running: {} }))
      .mockResolvedValueOnce(podStatus({ waiting: { reason: "ContainerCreating" } }))
      .mockResolvedValueOnce(podStatus({ running: {} }, 1, "docker.io/library/app:2"));

    await state.apply();

    expect(dependencies.patch).toHaveBeenCalledWith(expect.objectContaining({ kind: "Pod", name: "web-abc" }), {
      spec: { containers: [{ name: "app", image: "app:2" }] },
    });
    expect(dependencies.readPod).toHaveBeenCalledTimes(3);
    expect(dependencies.notifySuccess).toHaveBeenCalledWith("Pod web-abc runs app to app:2.");
    expect(state.isOpen).toBe(false);
  });

  it("stays open with the reason when the new image cannot be pulled", async () => {
    await opened(testPod());
    state.setScope("pod");
    state.setImage(state.containers[0], "app:missing");
    dependencies.readPod
      .mockResolvedValueOnce(podStatus({ running: {} }))
      .mockResolvedValue(podStatus({ waiting: { reason: "ImagePullBackOff", message: "not found" } }));

    await state.apply();

    expect(state.isOpen).toBe(true);
    expect(state.status).toContain("ImagePullBackOff: not found");
    expect(state.applying).toBe(false);
  });

  it("lets the original image be set again after a failed change", async () => {
    await opened(testPod());
    state.setScope("pod");
    state.setImage(state.containers[0], "app:missing");
    dependencies.readPod
      .mockResolvedValueOnce(podStatus({ running: {} }))
      .mockResolvedValueOnce(podStatus({ waiting: { reason: "ErrImagePull", message: "not found" } }));
    await state.apply();

    expect(state.imageOf(state.containers[0])).toBe("app:missing");

    const stillFailing = podStatus({ waiting: { reason: "ErrImagePull", message: "not found" } });

    dependencies.readPod
      .mockResolvedValueOnce(stillFailing)
      .mockResolvedValueOnce(stillFailing)
      .mockResolvedValueOnce(podStatus({ running: {} }, 1));
    state.setImage(state.containers[0], "app:1");
    expect(state.canApply).toBe(true);
    await state.apply();

    expect(dependencies.patch).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "Pod" }), {
      spec: { containers: [{ name: "app", image: "app:1" }] },
    });
    expect(state.isOpen).toBe(false);
  });

  it("gives up waiting after the timeout", async () => {
    await opened(testPod());
    state.setScope("pod");
    state.setImage(state.containers[0], "app:2");

    await state.apply();

    expect(dependencies.wait).toHaveBeenCalledTimes(rolloutTimeoutMs / rolloutPollMs + 1);
    expect(state.status).toContain("still does not run the new image");
  });

  it("shows why the patch was refused", async () => {
    dependencies.patch.mockRejectedValue(new Error("forbidden"));
    await opened(testDeployment());
    state.setImage(state.containers[1], "app:2");

    await state.apply();

    expect(state.status).toBe("Could not set the image: forbidden");
    expect(state.isOpen).toBe(true);
  });
});
