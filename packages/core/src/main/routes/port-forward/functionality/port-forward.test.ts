/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PortForward } from "./port-forward";
import type { ChildProcessWithoutNullStreams } from "node:child_process";

import type { Logger } from "@nibamot/logger";

const createPortForward = () =>
  new PortForward(
    {
      logger: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), silly: vi.fn(), warn: vi.fn() } as Logger,
      getKubectlBinPath: async () => "/some-kubectl",
      getPortFromStream: async () => 12345,
    },
    "/some-directory-for-temp/kubeconfig-some-cluster-id",
    {
      clusterId: "some-cluster-id",
      kind: "pod",
      namespace: "some-namespace",
      name: "some-pod",
      port: 80,
      forwardPort: 0,
    },
  );

/**
 * A child process that exits when it is killed, unless `exitsOnKill` is
 * false, and emits "exit" asynchronously as a real one does.
 */
const createFakeProcess = ({ exitsOnKill = true } = {}) => {
  const child = Object.assign(new EventEmitter(), {
    exitCode: null as number | null,
    signalCode: null as NodeJS.Signals | null,
    kill: vi.fn(() => {
      if (exitsOnKill) {
        setTimeout(() => {
          child.signalCode = "SIGTERM";
          child.emit("exit", null, "SIGTERM");
        }, 100);
      }

      return true;
    }),
  });

  return child;
};

describe("PortForward", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  describe("stop", () => {
    it("resolves only once the kubectl process has exited", async () => {
      vi.useFakeTimers();

      const portForward = createPortForward();
      const child = createFakeProcess();
      let stopped = false;

      portForward.process = child as unknown as ChildProcessWithoutNullStreams;

      const stopping = portForward.stop().then(() => {
        stopped = true;
      });

      expect(child.kill).toHaveBeenCalledOnce();

      await vi.advanceTimersByTimeAsync(99);
      expect(stopped).toBe(false);

      await vi.advanceTimersByTimeAsync(1);
      await stopping;
      expect(stopped).toBe(true);
      expect(child.listenerCount("exit")).toBe(0);
    });

    it("rejects when the kubectl process has not exited in time", async () => {
      vi.useFakeTimers();

      const portForward = createPortForward();
      const child = createFakeProcess({ exitsOnKill: false });

      portForward.process = child as unknown as ChildProcessWithoutNullStreams;

      const stopping = portForward.stop(1000);
      const rejected = expect(stopping).rejects.toThrow("kubectl port-forward did not exit within 1000ms");

      await vi.advanceTimersByTimeAsync(1000);
      await rejected;
      expect(child.listenerCount("exit")).toBe(0);
    });

    it("resolves at once when the kubectl process has already exited", async () => {
      const portForward = createPortForward();
      const child = createFakeProcess();

      child.exitCode = 1;
      portForward.process = child as unknown as ChildProcessWithoutNullStreams;

      await portForward.stop();

      expect(child.kill).not.toHaveBeenCalled();
    });

    it("resolves at once when no kubectl process was started", async () => {
      await expect(createPortForward().stop()).resolves.toBeUndefined();
    });
  });
});
