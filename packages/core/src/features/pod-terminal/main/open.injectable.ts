/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { loggerInjectionToken } from "@nibamot/logger";
import { getInjectable } from "@ogre-tools/injectable";
import emitAppEventInjectable from "../../../common/app-event-bus/emit-event.injectable";
import execFileInjectable from "../../../common/fs/exec-file.injectable";
import statInjectable from "../../../common/fs/stat.injectable";
import appNameInjectable from "../../../common/vars/app-name.injectable";
import defaultShellInjectable from "../../../common/vars/default-shell.injectable";
import isMacInjectable from "../../../common/vars/is-mac.injectable";
import isWindowsInjectable from "../../../common/vars/is-windows.injectable";
import kubeconfigManagerInjectable from "../../../main/kubeconfig-manager/kubeconfig-manager.injectable";
import createKubectlInjectable from "../../../main/kubectl/create-kubectl.injectable";
import withLensProxyCredentialEnvInjectable from "../../../main/lens-proxy/with-lens-proxy-credential-env.injectable";
import shellSessionProcessesInjectable from "../../../main/shell-session/processes.injectable";
import { kubectlStatusOptionsFor, terminalStatusReporterFor } from "../../../main/shell-session/send-terminal-status";
import shellSessionEnvsInjectable from "../../../main/shell-session/shell-envs.injectable";
import spawnPtyInjectable from "../../../main/shell-session/spawn-pty.injectable";
import { closedDuring, websocketClosedSignal } from "../../../main/shell-session/websocket-closed";
import computeShellEnvironmentInjectable from "../../shell-sync/main/compute-shell-environment.injectable";
import userShellSettingInjectable from "../../user-preferences/common/shell-setting.injectable";
import { buildVersionInitializable } from "../../vars/build-version/common/token";
import { PodTerminalSession } from "./pod-terminal-session";

import type WebSocket from "ws";

import type { Cluster } from "../../../common/cluster/cluster";
import type { PodTerminalTarget } from "../common/pod-terminal";
import type { PodTerminalSessionDependencies } from "./pod-terminal-session";

export interface OpenPodTerminalSessionArgs {
  websocket: WebSocket;
  cluster: Cluster;
  tabId: string;
  target: PodTerminalTarget;
}

export type OpenPodTerminalSession = (args: OpenPodTerminalSessionArgs) => Promise<void>;

const openPodTerminalSessionInjectable = getInjectable({
  id: "open-pod-terminal-session",

  instantiate: (di): OpenPodTerminalSession => {
    const createKubectl = di.inject(createKubectlInjectable);
    const logger = di.inject(loggerInjectionToken);
    const dependencies: Omit<PodTerminalSessionDependencies, "proxyKubeconfigPath" | "directoryContainingKubectl"> = {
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
      withLensProxyCredentialEnv: di.inject(withLensProxyCredentialEnvInjectable),
      spawnPty: di.inject(spawnPtyInjectable),
      emitAppEvent: di.inject(emitAppEventInjectable),
      stat: di.inject(statInjectable),
      execFile: di.inject(execFileInjectable),
    };

    return async (args) => {
      // Before the first await, so that a tab closed during any of them is seen.
      const signal = websocketClosedSignal(args.websocket);
      const closed = (stage: string) => closedDuring(signal, logger, `${args.cluster.id}:${args.tabId}`, stage);
      const kubectl = createKubectl(args.cluster.version.get());
      const kubeconfigManager = di.inject(kubeconfigManagerInjectable, args.cluster);
      const status = terminalStatusReporterFor(args.websocket);

      status.info("Starting cluster proxy ...");
      const proxyKubeconfigPath = await kubeconfigManager.ensurePath();

      if (closed("starting the cluster proxy")) {
        return;
      }

      const kubectlStatus = kubectlStatusOptionsFor(kubectl.kubectlVersion, status);

      status.info(`Checking kubectl v${kubectl.kubectlVersion} ...`);

      const directoryContainingKubectl = await kubectl.binDir(kubectlStatus).finally(() => kubectlStatus.done());

      if (closed(`checking kubectl v${kubectl.kubectlVersion}`)) {
        return;
      }

      const session = new PodTerminalSession(
        { ...dependencies, proxyKubeconfigPath, directoryContainingKubectl },
        { kubectl, ...args, signal },
      );

      return session.open();
    };
  },
});

export default openPodTerminalSessionInjectable;
