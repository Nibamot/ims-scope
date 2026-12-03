/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import path from "node:path";
import { CoreV1Api } from "@kubernetes/client-node";
import { loggerInjectionToken } from "@nibamot/logger";
import { getInjectable } from "@ogre-tools/injectable";
import { get } from "es-toolkit/compat";
import WebSocket from "ws";
import emitAppEventInjectable from "../../../common/app-event-bus/emit-event.injectable";
import directoryForTempInjectable from "../../../common/app-paths/directory-for-temp/directory-for-temp.injectable";
import execFileInjectable from "../../../common/fs/exec-file.injectable";
import statInjectable from "../../../common/fs/stat.injectable";
import unlinkInjectable from "../../../common/fs/unlink.injectable";
import writeFileInjectable from "../../../common/fs/write-file.injectable";
import appNameInjectable from "../../../common/vars/app-name.injectable";
import defaultShellInjectable from "../../../common/vars/default-shell.injectable";
import isMacInjectable from "../../../common/vars/is-mac.injectable";
import isWindowsInjectable from "../../../common/vars/is-windows.injectable";
import loadProxyKubeconfigInjectable from "../../../main/cluster/load-proxy-kubeconfig.injectable";
import kubeconfigManagerInjectable from "../../../main/kubeconfig-manager/kubeconfig-manager.injectable";
import createKubectlInjectable from "../../../main/kubectl/create-kubectl.injectable";
import withLensProxyCredentialEnvInjectable from "../../../main/lens-proxy/with-lens-proxy-credential-env.injectable";
import shellSessionProcessesInjectable from "../../../main/shell-session/processes.injectable";
import { kubectlStatusOptionsFor, terminalStatusReporterFor } from "../../../main/shell-session/send-terminal-status";
import shellSessionEnvsInjectable from "../../../main/shell-session/shell-envs.injectable";
import spawnPtyInjectable from "../../../main/shell-session/spawn-pty.injectable";
import { describeError } from "../../../main/shell-session/temp-shell-session/temp-shell-session";
import computeShellEnvironmentInjectable from "../../shell-sync/main/compute-shell-environment.injectable";
import userShellSettingInjectable from "../../user-preferences/common/shell-setting.injectable";
import { buildVersionInitializable } from "../../vars/build-version/common/token";
import { debugContainerCreateArgs } from "../common/debug-container";
import { DebugContainerShellSession } from "./shell-session";

import type { Cluster } from "../../../common/cluster/cluster";
import type { ShellSessionDependencies } from "../../../main/shell-session/shell-session";
import type { DebugContainerSpec } from "../common/debug-container";

/**
 * How long a session waits for a debug container to start, which includes pulling its image.
 */
const startTimeout = 5 * 60 * 1000;

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export interface OpenDebugContainerShellArgs {
  websocket: WebSocket;
  cluster: Cluster;
  tabId: string;
  debugContainer: DebugContainerSpec;
}

export type OpenDebugContainerShell = (args: OpenDebugContainerShellArgs) => Promise<void>;

const openDebugContainerShellInjectable = getInjectable({
  id: "open-debug-container-shell",
  instantiate: (di): OpenDebugContainerShell => {
    const createKubectl = di.inject(createKubectlInjectable);
    const directoryForTemp = di.inject(directoryForTempInjectable);
    const writeFile = di.inject(writeFileInjectable);
    const unlink = di.inject(unlinkInjectable);
    const execFile = di.inject(execFileInjectable);
    const withLensProxyCredentialEnv = di.inject(withLensProxyCredentialEnvInjectable);
    const logger = di.inject(loggerInjectionToken);
    const dependencies: Omit<ShellSessionDependencies, "proxyKubeconfigPath" | "directoryContainingKubectl"> = {
      isMac: di.inject(isMacInjectable),
      isWindows: di.inject(isWindowsInjectable),
      defaultShell: di.inject(defaultShellInjectable),
      logger,
      userShellSetting: di.inject(userShellSettingInjectable),
      appName: di.inject(appNameInjectable),
      buildVersion: di.inject(buildVersionInitializable.stateToken),
      shellSessionEnvs: di.inject(shellSessionEnvsInjectable),
      shellSessionProcesses: di.inject(shellSessionProcessesInjectable),
      computeShellEnvironment: di.inject(computeShellEnvironmentInjectable),
      withLensProxyCredentialEnv,
      spawnPty: di.inject(spawnPtyInjectable),
      emitAppEvent: di.inject(emitAppEventInjectable),
      stat: di.inject(statInjectable),
    };

    return async ({ debugContainer, ...args }) => {
      // The tab can close at any of the slow steps below: stop there rather than add a container
      // nobody will attach to.
      const closed = (stage: string) => {
        if (args.websocket.readyState === WebSocket.OPEN) {
          return false;
        }

        logger.info(`[DEBUG-CONTAINER]: ${args.cluster.id}:${args.tabId} closed while ${stage}`);

        return true;
      };
      const status = terminalStatusReporterFor(args.websocket);
      const kubectl = createKubectl(args.cluster.version.get());

      status.info("Preparing debug container ...");
      const proxyKubeconfigPath = await di.inject(kubeconfigManagerInjectable, args.cluster).ensurePath();

      if (closed("starting the cluster proxy")) return;

      const kubectlStatus = kubectlStatusOptionsFor(kubectl.kubectlVersion, status);
      const directoryContainingKubectl = await kubectl.binDir(kubectlStatus).finally(() => kubectlStatus.done());
      const kubectlPath = await kubectl.getPath();

      if (closed("preparing kubectl")) return;

      const proxyKubeconfig = await di.inject(loadProxyKubeconfigInjectable, args.cluster)();
      const coreApi = proxyKubeconfig.makeApiClient(CoreV1Api);
      const readPod = async () => {
        try {
          return await coreApi.readNamespacedPod({ name: debugContainer.pod, namespace: debugContainer.namespace });
        } catch (error) {
          if (get(error, "code") === 404) {
            return undefined;
          }

          throw new Error(describeError(error));
        }
      };
      const createContainer = async () => {
        const customFile = debugContainer.custom
          ? path.join(directoryForTemp, `${debugContainer.container}.custom.yaml`)
          : undefined;

        try {
          if (customFile) await writeFile(customFile, debugContainer.custom!, { mode: 0o600 });

          const result = await execFile(
            kubectlPath,
            ["--kubeconfig", proxyKubeconfigPath, ...debugContainerCreateArgs(debugContainer, customFile)],
            {
              timeout: 60_000,
              windowsHide: true,
              env: withLensProxyCredentialEnv({ ...process.env }),
            },
          );

          if (!result.callWasSuccessful) throw new Error(result.error.stderr.trim() || result.error.message);
        } finally {
          if (customFile) await unlink(customFile).catch(() => {});
        }
      };

      // A restored or reconnected tab attaches to the container it created before: a pod can never
      // remove an ephemeral container, so creating one each time would pile them up.
      for (let created = false, started = Date.now(); ; ) {
        const pod = await readPod();

        if (closed("reading the pod")) return;

        if (!pod || pod.metadata?.uid !== debugContainer.podUid) {
          throw new Error(`The pod ${debugContainer.pod} was deleted or replaced. Open a new debugger from its menu.`);
        }

        const exists = pod.spec?.ephemeralContainers?.some(({ name }) => name === debugContainer.container);
        const state = pod.status?.ephemeralContainerStatuses?.find(
          ({ name }) => name === debugContainer.container,
        )?.state;

        if (state?.running) break;

        if (state?.terminated) {
          throw new Error(
            `The debug container ${debugContainer.container} has exited (${state.terminated.reason ?? `code ${state.terminated.exitCode}`}). Open a new debugger from the menu of the pod.`,
          );
        }

        if (!exists) {
          if (created) throw new Error(`The debug container ${debugContainer.container} was not added to the pod.`);
          status.info(`Adding ${debugContainer.container} to the pod ...`);
          await createContainer();
          created = true;

          if (closed("adding the debug container")) return;
          continue;
        }

        if (Date.now() - started > startTimeout) {
          throw new Error(
            `The debug container ${debugContainer.container} has not started. It stays in the pod; restart the session to attach once it runs.`,
          );
        }

        status.info(
          state?.waiting
            ? `Waiting for ${debugContainer.container}: ${state.waiting.message || state.waiting.reason}`
            : `Waiting for ${debugContainer.container} to start ...`,
        );
        await delay(1000);

        if (closed("waiting for the debug container")) return;
      }

      return new DebugContainerShellSession(
        { ...dependencies, proxyKubeconfigPath, directoryContainingKubectl },
        { ...args, kubectl, debugContainer },
      ).open();
    };
  },
});

export default openDebugContainerShellInjectable;
