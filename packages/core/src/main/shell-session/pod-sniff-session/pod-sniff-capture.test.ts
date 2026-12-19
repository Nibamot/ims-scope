/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { EventEmitter } from "node:events";
import { TerminalChannels } from "../../../common/terminal/channels";
import { closeEndsCapture, PodSniffCapture } from "./pod-sniff-capture";

import type { Logger } from "@nibamot/logger";

import type { Mock } from "vitest";
import type WebSocket from "ws";

class FakeSocket extends EventEmitter {
  readonly OPEN = 1;
  readyState = 1;
  readonly sent: string[] = [];

  send(data: string) {
    this.sent.push(data);
  }

  /** The text of what was written into the tab. */
  get output() {
    return this.sent
      .map((raw) => JSON.parse(raw))
      .filter((message) => message.type === TerminalChannels.STDOUT)
      .map((message) => message.data)
      .join("");
  }

  drop(code: number) {
    this.readyState = 3;
    this.emit("close", code);
  }

  type(data: string) {
    this.emit("message", Buffer.from(JSON.stringify({ type: TerminalChannels.STDIN, data })));
  }

  command(data: string) {
    this.emit("message", Buffer.from(JSON.stringify({ type: TerminalChannels.TRAFFIC_COMMAND, data })));
  }

  /** The traffic updates sent to the tab. */
  get traffic() {
    return this.sent
      .map((raw) => JSON.parse(raw))
      .filter((message) => message.type === TerminalChannels.TRAFFIC)
      .map((message) => message.data);
  }
}

const socket = () => new FakeSocket() as FakeSocket & WebSocket;

describe("PodSniffCapture", () => {
  let forget: Mock<() => void>;
  let stopper: Mock<(reason: string) => void>;
  let clusterDisconnected: boolean;
  let capture: PodSniffCapture;

  beforeEach(() => {
    vi.useFakeTimers({ now: 1_000_000 });
    forget = vi.fn<() => void>();
    stopper = vi.fn<(reason: string) => void>();
    clusterDisconnected = false;
    capture = new PodSniffCapture({
      logger: { info: vi.fn() } as unknown as Logger,
      target: "team-a/api",
      expiresAt: 1_000_000 + 60_000,
      forget,
      clusterDisconnected: () => clusterDisconnected,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("keeps running when the connection drops, and sends its output to the tab that reattaches", () => {
    const first = socket();

    capture.attach(first);
    capture.start(stopper);
    first.drop(1006);

    expect(stopper).not.toHaveBeenCalled();
    expect(forget).not.toHaveBeenCalled();

    capture.print("lost");

    const second = socket();

    capture.attach(second);
    capture.greet();
    capture.print("tcpdump: listening");

    expect(first.output).toBe("");
    expect(second.output).toBe(
      "Reconnected to the capture of pod team-a/api, which is still running.\r\ntcpdump: listening\r\n",
    );
  });

  it("stops when the tab is closed or restarted", () => {
    expect([1000, 1005].map(closeEndsCapture)).toEqual([true, true]);
    expect([1001, 1006, 4000].map(closeEndsCapture)).toEqual([false, false, false]);

    const tab = socket();

    capture.attach(tab);
    capture.start(stopper);
    tab.drop(1005);

    expect(stopper).toHaveBeenCalledWith("the tab was closed");
    expect(forget).toHaveBeenCalled();
  });

  it("stops on a dropped connection when the cluster is disconnected, as nothing could reattach", () => {
    const tab = socket();

    clusterDisconnected = true;
    capture.attach(tab);
    capture.start(stopper);
    tab.drop(1006);

    expect(stopper).toHaveBeenCalledWith("the tab was closed");
  });

  it("stops on Ctrl+C from the current tab", () => {
    const tab = socket();

    capture.attach(tab);
    capture.start(stopper);
    tab.type("\x03");

    expect(stopper).toHaveBeenCalledWith("Ctrl+C in the tab");
  });

  it("does not start once the tab was closed while it was starting", () => {
    const tab = socket();

    capture.attach(tab);
    tab.drop(1000);

    expect(capture.start(stopper)).toBe(false);
    expect(capture.ended).toBe(true);
  });

  it("shows a tab reattaching after the end how it ended, until the capture's time is up", () => {
    capture.attach(socket());
    capture.start(stopper);
    capture.finish("Capture stopped. Wireshark keeps the packets captured so far.");
    capture.stop("Ctrl+C in the tab");

    expect(stopper).not.toHaveBeenCalled();

    const later = socket();

    capture.attach(later);
    capture.greet();

    expect(later.output).toBe("Capture stopped. Wireshark keeps the packets captured so far.\r\n");
    expect(forget).not.toHaveBeenCalled();

    vi.advanceTimersByTime(60_000);

    expect(forget).toHaveBeenCalled();
  });

  it("reports a failed start to a tab that reattached while it started, and to no other", () => {
    const first = socket();
    const second = socket();

    capture.attach(first);
    first.drop(1006);
    capture.attach(second);
    capture.failedToStart("ErrImagePull: pull access denied", first);

    expect(forget).toHaveBeenCalled();
    expect(second.sent.map((raw) => JSON.parse(raw))).toEqual([
      expect.objectContaining({ type: TerminalChannels.STATUS }),
    ]);
    expect(first.sent).toEqual([]);
  });

  describe("traffic shown in the app", () => {
    const entry = { id: 1, protocol: "DNS", time: 0, client: { ip: "a", port: 1 }, server: { ip: "b", port: 53 } };
    const traffic = () => ({
      snapshot: vi.fn(() => ({ reset: true, entries: [entry] }) as never),
      command: vi.fn(),
    });

    it("sends everything so far to the tab, and again to a tab that reattaches", () => {
      const source = traffic();
      const first = socket();

      capture.attach(first);
      capture.start(stopper);
      capture.showTraffic(source);
      first.drop(1006);

      const second = socket();

      capture.attach(second);
      capture.greet();

      expect(first.traffic).toEqual([{ reset: true, entries: [entry] }]);
      expect(second.traffic).toEqual([{ reset: true, entries: [entry] }]);
    });

    it("passes the tab's commands on, and ignores unknown ones", () => {
      const source = traffic();
      const tab = socket();

      capture.attach(tab);
      capture.showTraffic(source);
      tab.command("save-pcap");
      tab.command("rm -rf");

      expect(source.command.mock.calls).toEqual([["save-pcap"]]);
    });
  });
});
