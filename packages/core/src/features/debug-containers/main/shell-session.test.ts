/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { EventEmitter } from "node:events";
import { computed } from "mobx";
import { WebSocketCloseEvent } from "../../../main/shell-session/shell-session";
import { debugSpec } from "../test-utils";
import { DebugContainerShellSession } from "./shell-session";

import type { IPty } from "node-pty";
import type WebSocket from "ws";

import type { Cluster } from "../../../common/cluster/cluster";
import type { Kubectl } from "../../../main/kubectl/kubectl";
import type { ShellSessionDependencies } from "../../../main/shell-session/shell-session";

describe("debugger terminal lifecycle", () => {
  it.each([{ isWindows: false }, { isWindows: true }])(
    "attaches to the debugger and leaves it running when the terminal closes: %j",
    async ({ isWindows }) => {
      const socket = Object.assign(new EventEmitter(), { send: vi.fn(), readyState: 1 });
      const pty = { onData: vi.fn(), onExit: vi.fn(), kill: vi.fn(), write: vi.fn(), resize: vi.fn() };
      const spawnPty = vi.fn(() => pty as unknown as IPty);
      const dependencies: ShellSessionDependencies = {
        isWindows,
        isMac: false,
        defaultShell: "sh",
        userShellSetting: computed(() => null),
        appName: "IMS-Scope",
        buildVersion: "test",
        proxyKubeconfigPath: "path with spaces/kubeconfig",
        directoryContainingKubectl: "path with spaces",
        logger: {
          info: vi.fn(),
          warn: vi.fn(),
          debug: vi.fn(),
          error: vi.fn(),
        } as unknown as ShellSessionDependencies["logger"],
        shellSessionEnvs: new Map(),
        shellSessionProcesses: new Map(),
        computeShellEnvironment: vi.fn(async () => ({
          callWasSuccessful: true as const,
          response: { PATH: "/usr/bin" },
        })),
        withLensProxyCredentialEnv: (env) => env,
        spawnPty,
        emitAppEvent: vi.fn(),
        stat: vi.fn(),
      };
      const session = new DebugContainerShellSession(dependencies, {
        websocket: socket as unknown as WebSocket,
        cluster: { id: "test-cluster", preferences: {}, getMeta: () => ({}) } as unknown as Cluster,
        tabId: "debug-tab",
        debugContainer: debugSpec,
        kubectl: { getPath: async () => "path with spaces/kubectl" } as unknown as Kubectl,
      });

      await session.open();

      expect(spawnPty).toHaveBeenCalledWith(
        "path with spaces/kubectl",
        [
          "--kubeconfig",
          "path with spaces/kubeconfig",
          "attach",
          "--namespace",
          "default",
          "app",
          "--container=ims-debug-123",
          "--stdin",
          "--tty",
        ],
        expect.anything(),
      );
      expect(socket.send).toHaveBeenCalledWith(
        expect.stringContaining("Typing exit in the shell stops the debug container"),
      );
      socket.emit("close", WebSocketCloseEvent.NormalClosure);
      expect(pty.kill).toHaveBeenCalledOnce();
      expect(dependencies.shellSessionProcesses.size).toBe(0);
    },
  );
});
