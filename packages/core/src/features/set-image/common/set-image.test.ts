/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import {
  buildSetImagePatch,
  changedImages,
  classifyImageRollout,
  containerBaselines,
  controllerOf,
  imageError,
  listContainerImages,
  normalizeImage,
} from "./set-image";

import type { V1ContainerStatus, V1Pod } from "@kubernetes/client-node";

const spec = {
  initContainers: [{ name: "migrate", image: "app:1" }],
  containers: [
    { name: "app", image: "app:1" },
    { name: "proxy", image: "envoy:1.30" },
  ],
};

describe("listContainerImages", () => {
  it("lists init containers too for a pod template", () => {
    expect(listContainerImages(spec, { inPlace: false })).toEqual([
      { name: "migrate", image: "app:1", init: true },
      { name: "app", image: "app:1", init: false },
      { name: "proxy", image: "envoy:1.30", init: false },
    ]);
  });

  it("leaves out init containers of a running pod, which would not run again", () => {
    expect(listContainerImages(spec, { inPlace: true }).map(({ name }) => name)).toEqual(["app", "proxy"]);
  });
});

describe("changedImages", () => {
  const current = listContainerImages(spec, { inPlace: false });

  it("returns only the edited images, trimmed, keeping init and regular containers apart", () => {
    expect(changedImages(current, { "init:migrate": " app:2 ", app: "app:1", proxy: "envoy:1.31" })).toEqual([
      { name: "migrate", image: "app:2", init: true },
      { name: "proxy", image: "envoy:1.31", init: false },
    ]);
  });
});

describe("imageError", () => {
  it("refuses an empty image or one with spaces", () => {
    expect(imageError("  ")).toBe("An image is required.");
    expect(imageError("nginx 1.27")).toBe("An image cannot contain spaces.");
    expect(imageError("registry.example.com:5000/team/app@sha256:abc")).toBeUndefined();
  });
});

describe("buildSetImagePatch", () => {
  const changes = [
    { name: "app", image: "app:2", init: false },
    { name: "migrate", image: "app:2", init: true },
  ];

  it("patches the containers of a pod by name", () => {
    expect(buildSetImagePatch("Pod", changes.slice(0, 1))).toEqual({
      spec: { containers: [{ name: "app", image: "app:2" }] },
    });
  });

  it("patches the pod template of a workload", () => {
    expect(buildSetImagePatch("Deployment", changes)).toEqual({
      spec: {
        template: {
          spec: {
            containers: [{ name: "app", image: "app:2" }],
            initContainers: [{ name: "migrate", image: "app:2" }],
          },
        },
      },
    });
  });
});

describe("normalizeImage", () => {
  it("resolves a Docker Hub reference the way the kubelet reports it", () => {
    expect(normalizeImage("nginx")).toBe("docker.io/library/nginx:latest");
    expect(normalizeImage("bitnami/redis:7")).toBe("docker.io/bitnami/redis:7");
    expect(normalizeImage("docker.io/library/nginx:latest")).toBe("docker.io/library/nginx:latest");
  });

  it("keeps a registry, its port, and a digest", () => {
    expect(normalizeImage("localhost:5000/app")).toBe("localhost:5000/app:latest");
    expect(normalizeImage("ghcr.io/org/app@sha256:abc")).toBe("ghcr.io/org/app@sha256:abc");
  });
});

describe("classifyImageRollout", () => {
  const change = [{ name: "app", image: "nginx:1.27", init: false }];
  const pod = (status: Partial<V1ContainerStatus>): V1Pod => ({
    status: {
      containerStatuses: [
        { name: "app", image: "docker.io/library/nginx:1.26", imageID: "", ready: false, restartCount: 0, ...status },
      ],
    },
  });

  it("waits while the container still runs the old image", () => {
    expect(classifyImageRollout(pod({ state: { running: {} } }), change, { app: { restartCount: 0 } })).toBeUndefined();
  });

  it("is done once the container runs the new image, however it is spelled", () => {
    expect(
      classifyImageRollout(pod({ image: "docker.io/library/nginx:1.27", state: { running: {} } }), change, {
        app: { restartCount: 0 },
      }),
    ).toEqual({ state: "done" });
  });

  it("is done once the container restarted and runs", () => {
    expect(
      classifyImageRollout(pod({ restartCount: 1, state: { running: {} } }), change, { app: { restartCount: 0 } }),
    ).toEqual({
      state: "done",
    });
  });

  it("does not count a pull error that was already there before the change", () => {
    const stale = { waiting: { reason: "ImagePullBackOff", message: 'Back-off pulling image "nginx:typo"' } };

    expect(
      classifyImageRollout(pod({ state: stale }), change, {
        app: { restartCount: 0, waiting: 'ImagePullBackOff: Back-off pulling image "nginx:typo"' },
      }),
    ).toBeUndefined();
  });

  it("fails when the image cannot be pulled", () => {
    expect(
      classifyImageRollout(pod({ state: { waiting: { reason: "ErrImagePull", message: "not found" } } }), change, {
        app: { restartCount: 0 },
      }),
    ).toEqual({ state: "failed", reason: "app: ErrImagePull: not found" });
  });
});

describe("controllerOf", () => {
  it("prefers the reference marked as controller", () => {
    expect(
      controllerOf([
        { kind: "Other", name: "a" },
        { kind: "ReplicaSet", name: "b", controller: true },
      ]),
    ).toEqual({ kind: "ReplicaSet", name: "b", controller: true });
    expect(controllerOf(undefined)).toBeUndefined();
  });
});

describe("containerBaselines", () => {
  it("keeps each container's restart count and why it waits", () => {
    expect(
      containerBaselines({
        status: {
          containerStatuses: [
            { name: "a", image: "x", imageID: "", ready: true, restartCount: 2, state: { running: {} } },
            {
              name: "b",
              image: "x",
              imageID: "",
              ready: false,
              restartCount: 0,
              state: { waiting: { reason: "ErrImagePull", message: "not found" } },
            },
          ],
        },
      }),
    ).toEqual({
      a: { restartCount: 2, waiting: undefined },
      b: { restartCount: 0, waiting: "ErrImagePull: not found" },
    });
  });
});
