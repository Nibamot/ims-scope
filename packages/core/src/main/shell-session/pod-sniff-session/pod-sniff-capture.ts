/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { TerminalChannels } from "../../../common/terminal/channels";
import { isTrafficCommand } from "../../../common/terminal/pod-traffic";
import { terminalStatusReporterFor } from "../send-terminal-status";
import { WebSocketCloseEvent } from "../shell-session";

import type { Logger } from "@nibamot/logger";

import type WebSocket from "ws";

import type { TerminalMessage } from "../../../common/terminal/channels";
import type { TrafficCommand, TrafficUpdate } from "../../../common/terminal/pod-traffic";

/**
 * Whether a tab's websocket closing ends its capture. The renderer closes the
 * socket itself, with no code or a normal one, when the tab is closed or its
 * session restarted. Any other close is a lost connection (the computer slept,
 * say), after which the renderer reconnects on its own to the same capture.
 */
export const closeEndsCapture = (code: number) =>
  code === WebSocketCloseEvent.NormalClosure || code === WebSocketCloseEvent.NoStatusReceived;

/**
 * The decoded traffic of a capture shown in the app's Traffic tab.
 */
export interface PodSniffTrafficSource {
  /** Everything decoded so far, for a tab that has just connected. */
  snapshot(): TrafficUpdate;
  /** Does what the tab asked for. */
  command(command: TrafficCommand): void;
}

export interface PodSniffCaptureArgs {
  logger: Logger;
  /** The pod, as namespace/name, for the log and the tab. */
  target: string;
  /** When the capture's time is up, in milliseconds since the epoch. */
  expiresAt: number;
  /** Removes the capture from the registry of running ones. */
  forget: () => void;
  /** Whether the cluster is disconnected, when nothing could reattach. */
  clusterDisconnected: () => boolean;
}

/**
 * A capture of a pod's traffic, apart from the tab showing it, so that a tab
 * whose connection dropped can reattach to it rather than start another one:
 * a second ephemeral container (which can never be removed from the pod) and
 * a second Wireshark window.
 */
export class PodSniffCapture {
  /** The connection of the tab, while it has one. */
  protected websocket?: WebSocket;
  /** Stops the running capture, once there is one. */
  protected stopper?: (reason: string) => void;
  /** Why the capture was stopped before it ran. */
  protected stopReason?: string;
  /** The last line of the tab, once the capture has ended. */
  protected endLine?: string;
  /** The decoded traffic, when the capture is shown in the app. */
  protected traffic?: PodSniffTrafficSource;

  constructor(protected readonly args: PodSniffCaptureArgs) {}

  get running() {
    return this.stopper !== undefined;
  }

  get ended() {
    return this.endLine !== undefined;
  }

  /** Makes `websocket` the tab's connection: output goes there, and Ctrl+C or a closed tab stops the capture. */
  attach(websocket: WebSocket) {
    const { logger, target, forget, clusterDisconnected } = this.args;

    this.websocket = websocket;

    websocket.on("message", (raw: unknown) => {
      try {
        const message: TerminalMessage = JSON.parse(String(raw));

        if (message.type === TerminalChannels.STDIN && message.data.includes("\x03")) {
          this.stop("Ctrl+C in the tab");
        } else if (message.type === TerminalChannels.TRAFFIC_COMMAND && isTrafficCommand(message.data)) {
          this.traffic?.command(message.data);
        }
      } catch {
        // not a terminal message: ignore
      }
    });

    websocket.once("close", (code: number) => {
      if (this.websocket === websocket) {
        this.websocket = undefined;
      }

      if (closeEndsCapture(code) || clusterDisconnected()) {
        this.stop("the tab was closed");
        forget();
      } else if (!this.ended) {
        logger.info(
          `[POD-SNIFF]: the tab of the capture of ${target} lost its connection (code ${code}): ` +
            "the capture keeps running for it to reattach",
        );
      }
    });
  }

  /**
   * Shows the capture's traffic in the tab, now and in every tab that
   * reattaches later.
   */
  showTraffic(traffic: PodSniffTrafficSource) {
    this.traffic = traffic;
    this.sendTraffic(traffic.snapshot());
  }

  /** Sends decoded traffic to the tab, when it has a connection. */
  sendTraffic(update: TrafficUpdate) {
    const { websocket } = this;

    if (websocket && websocket.readyState === websocket.OPEN) {
      const message: TerminalMessage = { type: TerminalChannels.TRAFFIC, data: update };

      websocket.send(JSON.stringify(message));
    }
  }

  /** Tells a tab that has just reattached where the capture stands. */
  greet() {
    if (this.endLine !== undefined) {
      this.print(this.endLine);
    } else if (this.running) {
      this.print(`Reconnected to the capture of pod ${this.args.target}, which is still running.`);
    } else if (this.websocket) {
      terminalStatusReporterFor(this.websocket).info("Reconnected: the capture is still starting ...");
    }

    if (this.traffic) {
      this.sendTraffic(this.traffic.snapshot());
    }
  }

  /**
   * Writes a line into the tab, when it has a connection. The first one also
   * marks the tab as ready, which clears the startup status lines.
   */
  print(line: string) {
    const { websocket } = this;

    if (websocket && websocket.readyState === websocket.OPEN) {
      const message: TerminalMessage = { type: TerminalChannels.STDOUT, data: `${line.replace(/\r?\n/g, "\r\n")}\r\n` };

      websocket.send(JSON.stringify(message));
    }
  }

  /**
   * Hands over how to stop the capture, now that it is about to run. Returns
   * `false` when it was stopped before then, and must not run at all.
   */
  start(stopper: (reason: string) => void): boolean {
    if (this.stopReason !== undefined) {
      this.args.logger.info(`[POD-SNIFF]: not starting the capture of ${this.args.target}: ${this.stopReason}`);
      this.finish("Capture stopped before it started.");

      return false;
    }

    this.stopper = stopper;

    return true;
  }

  stop(reason: string) {
    if (this.ended) {
      return;
    }

    if (this.stopper) {
      this.stopper(reason);
    } else {
      this.stopReason ??= reason;
    }
  }

  /**
   * Marks the capture as ended with `line`, which a tab reattaching later is
   * shown too, until the capture's time is up.
   */
  finish(line: string) {
    this.endLine = line;
    this.stopper = undefined;
    setTimeout(this.args.forget, Math.max(0, this.args.expiresAt - Date.now())).unref?.();
  }

  /**
   * Reports a start that failed to a tab that reattached while it was under
   * way: the tab that started it reports it itself.
   */
  failedToStart(message: string, startedBy: WebSocket) {
    this.args.forget();

    if (this.websocket && this.websocket !== startedBy) {
      terminalStatusReporterFor(this.websocket).error(`Failed to open the shell session: ${message}`);
    }
  }
}
