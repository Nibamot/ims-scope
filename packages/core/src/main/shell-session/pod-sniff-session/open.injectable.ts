/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { loggerInjectionToken } from "@nibamot/logger";
import { getInjectable } from "@ogre-tools/injectable";
import emitAppEventInjectable from "../../../common/app-event-bus/emit-event.injectable";
import directoryForTempInjectable from "../../../common/app-paths/directory-for-temp/directory-for-temp.injectable";
import removePathInjectable from "../../../common/fs/remove.injectable";
import statInjectable from "../../../common/fs/stat.injectable";
import writeFileInjectable from "../../../common/fs/write-file.injectable";
import appNameInjectable from "../../../common/vars/app-name.injectable";
import defaultShellInjectable from "../../../common/vars/default-shell.injectable";
import isMacInjectable from "../../../common/vars/is-mac.injectable";
import isWindowsInjectable from "../../../common/vars/is-windows.injectable";
import computeShellEnvironmentInjectable from "../../../features/shell-sync/main/compute-shell-environment.injectable";
import userShellSettingInjectable from "../../../features/user-preferences/common/shell-setting.injectable";
import { buildVersionInitializable } from "../../../features/vars/build-version/common/token";
import spawnInjectable from "../../child-process/spawn.injectable";
import loadProxyKubeconfigInjectable from "../../cluster/load-proxy-kubeconfig.injectable";
import electronDialogInjectable from "../../electron-app/features/electron-dialog.injectable";
import kubeconfigManagerInjectable from "../../kubeconfig-manager/kubeconfig-manager.injectable";
import createKubectlInjectable from "../../kubectl/create-kubectl.injectable";
import withLensProxyCredentialEnvInjectable from "../../lens-proxy/with-lens-proxy-credential-env.injectable";
import shellSessionProcessesInjectable from "../processes.injectable";
import { kubectlStatusOptionsFor, terminalStatusReporterFor } from "../send-terminal-status";
import shellSessionEnvsInjectable from "../shell-envs.injectable";
import spawnPtyInjectable from "../spawn-pty.injectable";
import { PodSniffSession } from "./pod-sniff-session";
import runningPodSniffsInjectable from "./running-pod-sniffs.injectable";

import type WebSocket from "ws";

import type { Cluster } from "../../../common/cluster/cluster";
import type { PodSniffSpec } from "../../../common/terminal/pod-sniff";
import type { PodSniffSessionDependencies } from "./pod-sniff-session";

export interface OpenPodSniffSessionArgs {
  websocket: WebSocket;
  cluster: Cluster;
  tabId: string;
  spec: PodSniffSpec;
}

export type OpenPodSniffSession = (args: OpenPodSniffSessionArgs) => Promise<void>;

const openPodSniffSessionInjectable = getInjectable({
  id: "open-pod-sniff-session",
  instantiate: (di): OpenPodSniffSession => {
    const createKubectl = di.inject(createKubectlInjectable);
    const dialog = di.inject(electronDialogInjectable);
    const dependencies: Omit<
      PodSniffSessionDependencies,
      "proxyKubeconfigPath" | "loadProxyKubeconfig" | "directoryContainingKubectl"
    > = {
      isMac: di.inject(isMacInjectable),
      isWindows: di.inject(isWindowsInjectable),
      defaultShell: di.inject(defaultShellInjectable),
      logger: di.inject(loggerInjectionToken),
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
      spawn: di.inject(spawnInjectable),
      platform: process.platform,
      runningPodSniffs: di.inject(runningPodSniffsInjectable),
      showSaveDialog: (options) => dialog.showSaveDialog(options),
      writeFile: di.inject(writeFileInjectable),
      removePath: di.inject(removePathInjectable),
      directoryForTemp: di.inject(directoryForTempInjectable),
    };

    return async (args) => {
      const kubectl = createKubectl(args.cluster.version.get());
      const kubeconfigManager = di.inject(kubeconfigManagerInjectable, args.cluster);
      const loadProxyKubeconfig = di.inject(loadProxyKubeconfigInjectable, args.cluster);
      const status = terminalStatusReporterFor(args.websocket);

      status.info("Starting cluster proxy ...");
      const proxyKubeconfigPath = await kubeconfigManager.ensurePath();

      const kubectlStatus = kubectlStatusOptionsFor(kubectl.kubectlVersion, status);

      status.info(`Checking kubectl v${kubectl.kubectlVersion} ...`);

      const directoryContainingKubectl = await kubectl.binDir(kubectlStatus).finally(() => kubectlStatus.done());

      const session = new PodSniffSession(
        {
          ...dependencies,
          loadProxyKubeconfig,
          proxyKubeconfigPath,
          directoryContainingKubectl,
        },
        { kubectl, ...args },
      );

      return session.open();
    };
  },
});

export default openPodSniffSessionInjectable;
