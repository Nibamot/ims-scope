/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import directoryForTempInjectable from "../../../common/app-paths/directory-for-temp/directory-for-temp.injectable";
import directoryForUserDataInjectable from "../../../common/app-paths/directory-for-user-data/directory-for-user-data.injectable";
import { Cluster } from "../../../common/cluster/cluster";
import execFileInjectable from "../../../common/fs/exec-file.injectable";
import unlinkInjectable from "../../../common/fs/unlink.injectable";
import writeFileInjectable from "../../../common/fs/write-file.injectable";
import loadProxyKubeconfigInjectable from "../../../main/cluster/load-proxy-kubeconfig.injectable";
import { getDiForUnitTesting } from "../../../main/getDiForUnitTesting";
import kubeconfigManagerInjectable from "../../../main/kubeconfig-manager/kubeconfig-manager.injectable";
import createKubectlInjectable from "../../../main/kubectl/create-kubectl.injectable";
import { buildVersionStateInjectable } from "../../vars/build-version/main/init.injectable";
import { debugTimeLimitScript } from "../common/debug-container";
import { debugSpec, debugTestPod } from "../test-utils";
import openDebugContainerShellInjectable from "./open-shell.injectable";
import { DebugContainerShellSession } from "./shell-session";

import type { KubeConfig } from "@kubernetes/client-node";
import type { DiContainer } from "@ogre-tools/injectable";
import type WebSocket from "ws";

import type { KubeconfigManager } from "../../../main/kubeconfig-manager/kubeconfig-manager";
import type { Kubectl } from "../../../main/kubectl/kubectl";
import type { DebugContainerSpec } from "../common/debug-container";

describe("opening a debug container terminal", () => {
  let di: DiContainer;
  let socket: WebSocket & { readyState: number };
  const kubeconfigPath = "/proxy/config";
  const kubectlPath = "/tools/kubectl";
  const ensurePath = vi.fn();
  const binDir = vi.fn();
  const readNamespacedPod = vi.fn();
  const execFile = vi.fn();
  const writeFile = vi.fn();
  const unlink = vi.fn();
  const cluster = new Cluster({ id: "test-cluster", contextName: "test", kubeConfigPath: "/test/config" });
  let open: ReturnType<typeof vi.spyOn>;

  const openShell = (debugContainer: DebugContainerSpec = debugSpec) =>
    di.inject(openDebugContainerShellInjectable)({ websocket: socket, cluster, tabId: "debug-tab", debugContainer });

  beforeEach(() => {
    vi.resetAllMocks();
    di = getDiForUnitTesting();
    di.override(directoryForUserDataInjectable, () => "/test-user-data");
    di.override(directoryForTempInjectable, () => "/test-tmp");
    di.override(buildVersionStateInjectable, () => "test-version");
    ensurePath.mockResolvedValue(kubeconfigPath);
    binDir.mockResolvedValue("/tools");
    execFile.mockResolvedValue({ callWasSuccessful: true, response: "" });
    writeFile.mockResolvedValue(undefined);
    unlink.mockResolvedValue(undefined);
    di.override(kubeconfigManagerInjectable, () => ({ ensurePath }) as unknown as KubeconfigManager);
    di.override(
      createKubectlInjectable,
      () => () => ({ kubectlVersion: "1.36.0", binDir, getPath: async () => kubectlPath }) as unknown as Kubectl,
    );
    di.override(
      loadProxyKubeconfigInjectable,
      () => async () => ({ makeApiClient: () => ({ readNamespacedPod }) }) as unknown as KubeConfig,
    );
    di.override(execFileInjectable, () => execFile);
    di.override(writeFileInjectable, () => writeFile);
    di.override(unlinkInjectable, () => unlink);
    socket = { send: vi.fn(), once: vi.fn(), readyState: 1, OPEN: 1 } as unknown as WebSocket & { readyState: number };
    open = vi.spyOn(DebugContainerShellSession.prototype, "open").mockResolvedValue();
  });

  afterEach(() => vi.restoreAllMocks());

  it("adds the container with kubectl debug, then attaches to it", async () => {
    readNamespacedPod
      .mockResolvedValueOnce(debugTestPod())
      .mockResolvedValueOnce(debugTestPod({ running: { startedAt: "now" } }));

    await openShell({ ...debugSpec, profile: "netadmin", env: ["A=1"] });

    expect(execFile).toHaveBeenCalledOnce();
    const [file, args] = execFile.mock.calls[0];

    expect(file).toBe(kubectlPath);
    expect(args).toEqual([
      "--kubeconfig",
      kubeconfigPath,
      "debug",
      "--namespace",
      "default",
      "app",
      "--container=ims-debug-123",
      "--image=alpine:latest",
      "--target=app",
      "--profile=netadmin",
      "--env=A=1",
      "--stdin",
      "--tty",
      "--attach=false",
      "--quiet",
    ]);
    expect(open).toHaveBeenCalledOnce();
  });

  it("runs a shell that ends itself after the time limit", async () => {
    readNamespacedPod
      .mockResolvedValueOnce(debugTestPod())
      .mockResolvedValueOnce(debugTestPod({ running: { startedAt: "now" } }));

    await openShell({ ...debugSpec, timeLimitMinutes: 90 });

    const args: string[] = execFile.mock.calls[0][1];

    expect(args.slice(args.indexOf("--quiet") + 1)).toEqual([
      "--",
      "sh",
      "-c",
      debugTimeLimitScript,
      "ims-debug",
      "5400",
    ]);
  });

  it("attaches to the container a restored tab created before", async () => {
    readNamespacedPod.mockResolvedValue(debugTestPod({ running: { startedAt: "now" } }));

    await openShell();

    expect(execFile).not.toHaveBeenCalled();
    expect(open).toHaveBeenCalledOnce();
  });

  it("waits for the container to start", async () => {
    readNamespacedPod
      .mockResolvedValueOnce(debugTestPod({ waiting: { reason: "ContainerCreating", message: "" } }))
      .mockResolvedValueOnce(debugTestPod({ running: { startedAt: "now" } }));

    await openShell();

    expect(readNamespacedPod).toHaveBeenCalledTimes(2);
    expect(socket.send).toHaveBeenCalledWith(expect.stringContaining("ContainerCreating"));
    expect(open).toHaveBeenCalledOnce();
  });

  it("passes a custom container spec in a file it removes afterwards", async () => {
    readNamespacedPod
      .mockResolvedValueOnce(debugTestPod())
      .mockResolvedValueOnce(debugTestPod({ running: { startedAt: "now" } }));

    await openShell({ ...debugSpec, custom: "securityContext:\n  privileged: true" });

    const customFile = "/test-tmp/ims-debug-123.custom.yaml";

    expect(writeFile).toHaveBeenCalledWith(customFile, "securityContext:\n  privileged: true", { mode: 0o600 });
    expect(execFile.mock.calls[0][1]).toContain(`--custom=${customFile}`);
    expect(unlink).toHaveBeenCalledWith(customFile);
  });

  it("reports the error of kubectl debug and removes the custom file", async () => {
    readNamespacedPod.mockResolvedValue(debugTestPod());
    execFile.mockResolvedValue({
      callWasSuccessful: false,
      error: { stderr: "error: ephemeral containers are disabled\n", message: "failed" },
    });

    await expect(openShell({ ...debugSpec, custom: "{}" })).rejects.toThrow("ephemeral containers are disabled");
    expect(unlink).toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
  });

  it("does not create another container when the one it added has exited", async () => {
    readNamespacedPod.mockResolvedValue(
      debugTestPod({ terminated: { exitCode: 0, reason: "Completed", startedAt: "then", finishedAt: "now" } }),
    );

    await expect(openShell()).rejects.toThrow("has exited (Completed)");
    expect(execFile).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
  });

  it("does not debug a pod that replaced the one the tab was opened for", async () => {
    readNamespacedPod.mockResolvedValue(debugTestPod(undefined, { uid: "other-uid" }));

    await expect(openShell()).rejects.toThrow("was deleted or replaced");
    expect(execFile).not.toHaveBeenCalled();
  });

  it("explains a pod that no longer exists", async () => {
    readNamespacedPod.mockRejectedValue(Object.assign(new Error("not found"), { code: 404 }));

    await expect(openShell()).rejects.toThrow("was deleted or replaced");
  });

  it.each(["proxy", "tools", "pod"])("stops when the terminal closes at the %s stage", async (stage) => {
    readNamespacedPod.mockResolvedValue(debugTestPod());
    const close = <T>(value: T) => {
      socket.readyState = 3;

      return value;
    };

    if (stage === "proxy") ensurePath.mockImplementation(async () => close(kubeconfigPath));
    if (stage === "tools") binDir.mockImplementation(async () => close("/tools"));
    if (stage === "pod") readNamespacedPod.mockImplementation(async () => close(debugTestPod()));

    await openShell();

    expect(execFile).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
  });
});
