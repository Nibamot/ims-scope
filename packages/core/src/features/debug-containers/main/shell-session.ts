/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { TerminalChannels } from "../../../common/terminal/channels";
import { ShellSession } from "../../../main/shell-session/shell-session";
import { debugContainerAttachArgs } from "../common/debug-container";

import type { ShellSessionArgs, ShellSessionDependencies } from "../../../main/shell-session/shell-session";
import type { DebugContainerSpec } from "../common/debug-container";

export interface DebugContainerShellSessionArgs extends ShellSessionArgs {
  debugContainer: DebugContainerSpec;
}

/**
 * Attaches the terminal to a debug container that is already running in its pod.
 */
export class DebugContainerShellSession extends ShellSession {
  readonly ShellType = "debug-container-shell";
  protected readonly cwd = undefined;
  private readonly debugContainer: DebugContainerSpec;

  constructor(dependencies: ShellSessionDependencies, { debugContainer, ...args }: DebugContainerShellSessionArgs) {
    super(dependencies, args);
    this.debugContainer = debugContainer;
  }

  async open() {
    const { proxyKubeconfigPath, shellSessionProcesses } = this.dependencies;

    if (!this.kubectl || !proxyKubeconfigPath) {
      throw new Error("A debugger requires a cluster");
    }

    const env = await this.getCachedShellEnv();
    const kubectlPath = await this.kubectl.getPath();

    this.status.info(`Attaching to ${this.debugContainer.container} ...`);

    const resume = shellSessionProcesses.has(this.terminalId);

    await this.openShellProcess(
      kubectlPath,
      ["--kubeconfig", proxyKubeconfigPath, ...debugContainerAttachArgs(this.debugContainer)],
      env,
    );

    // Sent once kubectl has started, which prints its own hint about the prompt only after it has
    // connected, so this line comes first. A resumed session has shown it already.
    if (this.running && !resume) {
      const { timeLimitMinutes } = this.debugContainer;
      const limit = timeLimitMinutes
        ? ` It stops by itself ${timeLimitMinutes} minute${timeLimitMinutes === 1 ? "" : "s"} after it started.`
        : "";

      this.send({
        type: TerminalChannels.STDOUT,
        data: `Typing exit in the shell stops the debug container. Closing this tab leaves it running.${limit}\r\n`,
      });
    }
  }
}
