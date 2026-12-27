/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Copyright (c) OpenLens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { loggerInjectionToken } from "@nibamot/logger";
import { getInjectable } from "@ogre-tools/injectable";
import { WebSocketServer } from "ws";
import { parsePodSniffQuery } from "../../../common/terminal/pod-sniff";
import { parseTempShellQuery } from "../../../common/terminal/temp-shell";
import {
  debugContainerSpecError,
  parseDebugContainerQuery,
} from "../../../features/debug-containers/common/debug-container";
import { parsePodTerminalQuery, podTerminalTargetError } from "../../../features/pod-terminal/common/pod-terminal";
import openShellSessionInjectable from "../../shell-session/create-shell-session.injectable";
import { messageOfError, terminalStatusReporterFor } from "../../shell-session/send-terminal-status";
import getClusterForRequestInjectable from "../get-cluster-for-request.injectable";
import { standaloneShellScope } from "./shell-request-authenticator/shell-request-authenticator";
import shellRequestAuthenticatorInjectable from "./shell-request-authenticator/shell-request-authenticator.injectable";

import type { LensProxyShellApiRequest } from "../lens-proxy";

const shellApiRequestInjectable = getInjectable({
  id: "shell-api-request",

  instantiate: (di): LensProxyShellApiRequest => {
    const openShellSession = di.inject(openShellSessionInjectable);
    const authenticateRequest = di.inject(shellRequestAuthenticatorInjectable).authenticate;
    const getClusterForRequest = di.inject(getClusterForRequestInjectable);
    const logger = di.inject(loggerInjectionToken);

    return ({ req, socket, head }) => {
      const { searchParams } = new URL(req.url ?? "", "http://localhost");
      const type = searchParams.get("type") ?? undefined;
      const nodeName = searchParams.get("node") ?? undefined;
      const shellToken = searchParams.get("shellToken") ?? undefined;
      const tabId = searchParams.get("id") ?? undefined;
      // A terminal opened outside of a cluster session has no cluster to look
      // up, and its token is minted under its own scope.
      const isStandalone = type === "standalone";
      const cluster = isStandalone ? undefined : getClusterForRequest(req);
      const scope = isStandalone ? standaloneShellScope : cluster?.id;
      let tempShell: ReturnType<typeof parseTempShellQuery>;
      let podSniff: ReturnType<typeof parsePodSniffQuery>;

      try {
        // temp shells and captures are cluster concepts by definition, like a
        // node shell
        tempShell = isStandalone ? undefined : parseTempShellQuery(searchParams);
        podSniff = isStandalone ? undefined : parsePodSniffQuery(searchParams);
      } catch (error) {
        logger.warn(`[SHELL-SESSION]: rejected a shell request: ${messageOfError(error)}`);
        socket.write("Invalid shell request");
        socket.end();

        return;
      }

      const debugContainer = isStandalone ? undefined : parseDebugContainerQuery(searchParams);
      const invalidDebugContainer = debugContainer && debugContainerSpecError(debugContainer);
      const podTerminal = isStandalone ? undefined : parsePodTerminalQuery(searchParams);
      const invalidPodTerminal = podTerminal && podTerminalTargetError(podTerminal);
      const shellKind = isStandalone
        ? "standalone"
        : podSniff
          ? "capture"
          : tempShell
            ? "temp"
            : debugContainer
              ? "debug container"
              : podTerminal
                ? `pod ${podTerminal.mode}`
                : nodeName
                  ? "node"
                  : "local";

      if (invalidDebugContainer) {
        logger.warn(`[SHELL-SESSION]: refused a debug container: ${invalidDebugContainer}`);
      }

      if (invalidPodTerminal) {
        logger.warn(`[SHELL-SESSION]: refused a pod terminal: ${invalidPodTerminal}`);
      }

      if (
        invalidDebugContainer ||
        invalidPodTerminal ||
        !tabId ||
        !scope ||
        !authenticateRequest(scope, tabId, shellToken)
      ) {
        socket.write("Invalid shell request");
        socket.end();
      } else {
        const ws = new WebSocketServer({ noServer: true });

        ws.handleUpgrade(req, socket, head, (websocket) => {
          openShellSession({
            websocket,
            cluster,
            tabId,
            // a node shell is a cluster concept by definition
            nodeName: isStandalone ? undefined : nodeName,
            tempShell,
            podSniff,
            ...(debugContainer ? { debugContainer } : {}),
            ...(podTerminal ? { podTerminal } : {}),
          }).catch((error) => {
            logger.error(`[SHELL-SESSION]: failed to open a ${shellKind} shell`, error);

            // Otherwise the tab is left showing a status line for a session
            // that will never start, next to a "Restart session" button with
            // no stated reason.
            terminalStatusReporterFor(websocket).error(`Failed to open the shell session: ${messageOfError(error)}`);
          });
        });
      }
    };
  },
});

export default shellApiRequestInjectable;
