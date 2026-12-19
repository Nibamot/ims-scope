/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { action, makeObservable, observable } from "mobx";
import { TerminalChannels } from "../../../../common/terminal/channels";
import { toPodSniffQuery } from "../../../../common/terminal/pod-sniff";
import { maxTrafficEntries } from "../../../../common/terminal/pod-traffic";

import type { PodSniffSpec } from "../../../../common/terminal/pod-sniff";
import type { TrafficCommand, TrafficEntry, TrafficUpdate } from "../../../../common/terminal/pod-traffic";
import type { CreateTerminalApi } from "../../../api/create-terminal-api.injectable";
import type { TerminalApi } from "../../../api/terminal-api";
import type { DockTab, TabId } from "../dock/store";

export interface PodTrafficTab extends DockTab {
  podSniff: PodSniffSpec;
}

/** The most lines of the capture's own messages that a tab keeps. */
const maxLogLines = 200;

// Terminal escape sequences, which the startup status lines are written with.
const escapeSequences = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*[A-Za-z]`, "g");

export const plainLine = (line: string) => line.replace(escapeSequences, "").replace(/\r/g, "").trimEnd();

/**
 * One Traffic tab's capture: its connection to the main process, and what it
 * has shown so far.
 */
export class PodTrafficSession {
  /** By id, so in the order they were seen. Not observable itself: see {@link version}. */
  protected readonly byId = new Map<number, TrafficEntry>();
  /** Changes whenever the entries do, so that views recompute only then. */
  @observable version = 0;
  @observable dropped = 0;
  @observable ended = false;
  @observable paused = false;
  /** The latest startup status, until the capture runs. */
  @observable status = "Connecting ...";
  @observable.shallow log: string[] = [];
  protected held: TrafficUpdate[] = [];

  constructor(readonly api: TerminalApi) {
    makeObservable(this);

    api.on("traffic", (update) => this.receive(update));
    api.on("status", (line, level) => this.onStatus(plainLine(line), level));
    api.on("data", (data) => this.onData(data));
  }

  get entries(): TrafficEntry[] {
    return [...this.byId.values()];
  }

  get size() {
    return this.byId.size;
  }

  get heldCount() {
    return this.held.reduce((sum, update) => sum + update.entries.length, 0);
  }

  @action
  receive(update: TrafficUpdate) {
    if (update.ended) {
      this.ended = true;
    }

    // A reset is applied while paused too, so that Clear and a reconnect are
    // never undone by what was held before them.
    if (this.paused && !update.reset) {
      this.held.push(update);
      this.version++;

      return;
    }

    if (update.reset) {
      this.held = [];
    }

    this.apply(update);
  }

  @action
  setPaused(paused: boolean) {
    this.paused = paused;

    if (!paused) {
      const held = this.held;

      this.held = [];
      held.forEach((update) => this.apply(update));
    }
  }

  @action
  clearLocally() {
    this.byId.clear();
    this.held = [];
    this.dropped = 0;
    this.version++;
  }

  send(command: TrafficCommand) {
    this.api.sendMessage({ type: TerminalChannels.TRAFFIC_COMMAND, data: command });
  }

  stop() {
    this.api.sendMessage({ type: TerminalChannels.STDIN, data: "\x03" });
  }

  protected apply(update: TrafficUpdate) {
    if (update.reset) {
      this.byId.clear();
    }

    for (const entry of update.entries) {
      this.byId.set(entry.id, entry);
    }

    // The main process keeps as many: this only matters after a long pause.
    for (const id of this.byId.keys()) {
      if (this.byId.size <= maxTrafficEntries) {
        break;
      }

      this.byId.delete(id);
    }

    if (update.dropped !== undefined) {
      this.dropped = update.dropped;
    }

    this.version++;
  }

  @action
  protected onStatus(line: string, level: "info" | "error") {
    if (level === "error") {
      this.addLog(line);
    } else {
      this.status = line;
    }
  }

  @action
  protected onData(data: string) {
    for (const line of data.split("\n").map(plainLine)) {
      if (line) {
        this.addLog(line);
      }
    }

    this.status = "";
  }

  protected addLog(line: string) {
    this.log = [...this.log, line].slice(-maxLogLines);
  }
}

interface Dependencies {
  createTerminalApi: CreateTerminalApi;
}

export class PodTrafficStore {
  protected readonly sessions = observable.map<TabId, PodTrafficSession>({}, { deep: false });

  constructor(protected readonly dependencies: Dependencies) {
    makeObservable(this);
  }

  /** The tab's session, connecting it first when it has none. */
  @action
  connect(tab: PodTrafficTab): PodTrafficSession {
    const existing = this.sessions.get(tab.id);

    if (existing) {
      return existing;
    }

    const api = this.dependencies.createTerminalApi({ id: tab.id, ...toPodSniffQuery(tab.podSniff) });
    const session = new PodTrafficSession(api);

    this.sessions.set(tab.id, session);
    void api.connect();

    return session;
  }

  get(tabId: TabId) {
    return this.sessions.get(tabId);
  }

  /** Ends the tab's capture: closing its connection stops it. */
  @action
  destroy(tabId: TabId) {
    this.sessions.get(tabId)?.api.destroy();
    this.sessions.delete(tabId);
  }
}
