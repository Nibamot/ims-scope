/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { stillRunningMessage, waitForContainerToStop } from "./wait-for-stop";

import type { V1ContainerState, V1Pod } from "@kubernetes/client-node";

const podWith = (state: V1ContainerState): V1Pod => ({
  status: {
    ephemeralContainerStatuses: [{ name: "ims-sniff-1", image: "", imageID: "", ready: false, restartCount: 0, state }],
  },
});

describe("waiting for a stopped container", () => {
  it("returns once the pod reports the container terminated", async () => {
    const readPod = vi
      .fn()
      .mockResolvedValueOnce(podWith({ running: { startedAt: new Date() } }))
      .mockResolvedValueOnce(podWith({ terminated: { exitCode: 0, reason: "Completed" } }));

    await expect(waitForContainerToStop({ readPod, container: "ims-sniff-1", intervalMs: 0 })).resolves.toBe(true);
    expect(readPod).toHaveBeenCalledTimes(2);
  });

  it("gives up when the container keeps running", async () => {
    const readPod = vi.fn().mockResolvedValue(podWith({ running: { startedAt: new Date() } }));

    await expect(
      waitForContainerToStop({ readPod, container: "ims-sniff-1", timeoutMs: 20, intervalMs: 5 }),
    ).resolves.toBe(false);
    expect(stillRunningMessage("ims-sniff-1")).toContain("ims-sniff-1 is still running");
  });
});
