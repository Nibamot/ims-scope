/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Copyright (c) OpenLens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { getOrInsertWith, interval } from "@nibamot/utilities";
import { observable, when } from "mobx";

import type { Pod, PodLogsQuery } from "@nibamot/kube-object";
import type { IntervalFn } from "@nibamot/utilities";

import type { IComputedValue } from "mobx";

import type { TabId } from "../dock/store";
import type { CallForLogs } from "./call-for-logs.injectable";
import type { LogTabData } from "./tab-store";

type PodLogLine = string;

const logLinesToLoad = 500;

// If the pod/tab data never becomes available (e.g. dropped from the watch stream), bound the
// wait so load()/loadMore() reject and clear isLoading instead of hanging forever.
const podDataWaitTimeoutMs = 30_000;

interface Dependencies {
  callForLogs: CallForLogs;
}

export class LogStore {
  protected podLogs = observable.map<TabId, PodLogLine[]>();
  protected refreshers = new Map<TabId, IntervalFn>();
  /**
   * The one pending load or poll of each tab, covering both the wait for the
   * Pod and the HTTP request. The refresher fires every few seconds while a
   * request may take up to its timeout, so without this they would pile up;
   * aborting it is how a stopped or superseded tab drops a late response.
   */
  private readonly requests = new Map<TabId, AbortController>();

  constructor(private dependencies: Dependencies) {}

  protected describeError(error: any): string[] {
    if (error?.error && !(error.message || error.reason || error.code)) {
      error = error.error;
    }

    // Raised by the request's AbortSignal.timeout(), a DOMException whose
    // numeric `code` (23) and missing `reason` mean nothing to the user.
    if (error?.name === "TimeoutError") {
      return ["Failed to load logs: the request timed out.", "Switch to another tab and back to try again."];
    }

    const message = [`Failed to load logs: ${error?.message ?? String(error)}`];

    if (error?.reason) {
      message.push(`Reason: ${error.reason}${error.code ? ` (${error.code})` : ""}`);
    }

    return message;
  }

  protected handlerError(tabId: TabId, error: any): void {
    this.stopLoadingLogs(tabId);
    this.podLogs.set(tabId, this.describeError(error));
  }

  /**
   * Function prepares tailLines param for passing to API request
   * Each time it increasing it's number, caused to fetch more logs.
   * Also, it handles loading errors, rewriting whole logs with error
   * messages
   */
  public async load(
    tabId: TabId,
    computedPod: IComputedValue<Pod | undefined>,
    logTabData: IComputedValue<LogTabData | undefined>,
  ): Promise<void> {
    // A manual load supersedes any poll or load from the previous tab selection.
    this.stopLoadingLogs(tabId);

    await this.loadForTab(
      tabId,
      computedPod,
      logTabData,
      { tailLines: this.getLogLines(tabId) + logLinesToLoad },
      (logs) => {
        this.getRefresher(tabId, computedPod, logTabData).start();
        this.podLogs.set(tabId, logs);
      },
      (error) => this.handlerError(tabId, error),
    );
  }

  private getRefresher(
    tabId: TabId,
    computedPod: IComputedValue<Pod | undefined>,
    logTabData: IComputedValue<LogTabData | undefined>,
  ): IntervalFn {
    return getOrInsertWith(this.refreshers, tabId, () =>
      interval(10, () => {
        if (this.podLogs.has(tabId)) {
          this.loadMore(tabId, computedPod, logTabData);
        }
      }),
    );
  }

  /**
   * Stop loading more logs for a given tab, and cancel its pending request
   * @param tabId The ID of the logs tab to stop loading more logs for
   */
  public stopLoadingLogs(tabId: TabId): void {
    this.refreshers.get(tabId)?.stop();
    this.refreshers.delete(tabId);
    this.cancelRequest(tabId);
  }

  private cancelRequest(tabId: TabId): void {
    this.requests.get(tabId)?.abort();
    this.requests.delete(tabId);
  }

  /**
   * Function is used to refresher/stream-like requests.
   * It changes 'sinceTime' param each time allowing to fetch logs
   * starting from last line received.
   * @param tabId
   */
  public async loadMore(
    tabId: TabId,
    computedPod: IComputedValue<Pod | undefined>,
    logTabData: IComputedValue<LogTabData | undefined>,
  ): Promise<void> {
    if (!this.podLogs.get(tabId)?.length) {
      return;
    }

    await this.loadForTab(
      tabId,
      computedPod,
      logTabData,
      { sinceTime: this.getLastSinceTime(tabId) },
      (logs) => {
        // Add newly received logs to bottom. Read the current lines: they may
        // have changed since the request started.
        this.podLogs.set(tabId, [...this.getLogs(tabId), ...logs.filter(Boolean)]);
      },
      (error) => {
        // A failed refresh keeps the logs already shown and leaves the refresher
        // running, so the next tick retries; replacing them with an error and
        // stopping would leave the tab dead until a manual reload.
        console.warn(`[LOG-STORE]: failed to refresh logs for tab ${tabId}, will retry`, error);
      },
    );
  }

  /**
   * Runs one load or poll of a tab, unless one is already pending. The result
   * and errors of a request canceled meanwhile are ignored.
   */
  private async loadForTab(
    tabId: TabId,
    computedPod: IComputedValue<Pod | undefined>,
    logTabData: IComputedValue<LogTabData | undefined>,
    params: Partial<PodLogsQuery>,
    onLoad: (logs: string[]) => void,
    onError: (error: unknown) => void,
  ): Promise<void> {
    if (this.requests.has(tabId)) {
      return;
    }

    const controller = new AbortController();

    this.requests.set(tabId, controller);

    try {
      const logs = await this.loadLogs(computedPod, logTabData, params, controller.signal);

      if (!controller.signal.aborted) {
        onLoad(logs);
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        onError(error);
      }
    } finally {
      // A canceled request must not remove the request started by a newer load.
      if (this.requests.get(tabId) === controller) {
        this.requests.delete(tabId);
      }
    }
  }

  /**
   * Main logs loading function adds necessary data to payload and makes
   * an API request
   * @param params request parameters described in IPodLogsQuery interface
   * @param signal cancels both the wait for the Pod and the request
   * @returns A fetch request promise
   */
  private async loadLogs(
    computedPod: IComputedValue<Pod | undefined>,
    logTabData: IComputedValue<LogTabData | undefined>,
    params: Partial<PodLogsQuery>,
    signal: AbortSignal,
  ): Promise<string[]> {
    let target: { pod: Pod; tabData: LogTabData } | undefined;

    await when(
      () => {
        const pod = computedPod.get();
        const tabData = logTabData.get();

        if (!pod || !tabData) {
          return false;
        }

        target = { pod, tabData };

        return true;
      },
      { signal, timeout: podDataWaitTimeoutMs },
    );
    signal.throwIfAborted();

    if (!target) {
      throw new Error("The Pod and the tab data are not available after the wait");
    }

    const {
      pod,
      tabData: { selectedContainer, showPrevious },
    } = target;
    const namespace = pod.getNs();
    const name = pod.getName();

    const result = await this.dependencies.callForLogs(
      { namespace, name },
      {
        ...params,
        timestamps: true, // Always setting timestamp to separate old logs from new ones
        container: selectedContainer,
        previous: showPrevious,
      },
      signal,
    );

    return result.trimEnd().replace(/\r/g, "\n").split("\n");
  }

  /**
   * @deprecated This depends on dockStore, which should be removed
   * Converts logs into a string array
   * @returns Length of log lines
   */
  get lines(): number {
    return this.logs.length;
  }

  getLogLines(tabId: TabId): number {
    return this.getLogs(tabId).length;
  }

  areLogsPresent(tabId: TabId): boolean {
    return !this.podLogs.has(tabId);
  }

  getLogs(tabId: TabId): string[] {
    return this.podLogs.get(tabId) ?? [];
  }

  getLogsWithoutTimestamps(tabId: TabId): string[] {
    return this.getLogs(tabId).map(this.removeTimestamps);
  }

  getTimestampSplitLogs(tabId: TabId): [string, string][] {
    return this.getLogs(tabId).map(this.splitOutTimestamp);
  }

  /**
   * @deprecated This now only returns the empty array
   * Returns logs with timestamps for selected tab
   */
  get logs(): string[] {
    return [];
  }

  /**
   * @deprecated This now only returns the empty array
   * Removes timestamps from each log line and returns changed logs
   * @returns Logs without timestamps
   */
  get logsWithoutTimestamps(): string[] {
    return this.logs.map((item) => this.removeTimestamps(item));
  }

  /**
   * It gets timestamps from all logs then returns last one + 1 second
   * (this allows to avoid getting the last stamp in the selection)
   * @param tabId
   */
  getLastSinceTime(tabId: TabId): string {
    const logs = this.podLogs.get(tabId) ?? [];
    const [timestamp] = this.getTimestamps(logs[logs.length - 1]) ?? [];
    const stamp = timestamp ? new Date(timestamp) : new Date();

    stamp.setSeconds(stamp.getSeconds() + 1); // avoid duplicates from last second

    return stamp.toISOString();
  }

  splitOutTimestamp(logs: string): [string, string] {
    const extraction = /^(\d+\S+)(.*)/m.exec(logs);

    if (!extraction || extraction.length < 3) {
      return ["", logs];
    }

    return [extraction[1], extraction[2]];
  }

  getTimestamps(logs: string) {
    return logs.match(/^\d+\S+/gm);
  }

  removeTimestamps(logs: string): string {
    return logs.replace(/^\d+.*?\s/gm, "");
  }

  clearLogs(tabId: TabId): void {
    // A request started before the logs were cleared would bring back stale lines.
    this.cancelRequest(tabId);
    this.podLogs.delete(tabId);
  }

  reload(
    tabId: TabId,
    computedPod: IComputedValue<Pod | undefined>,
    logTabData: IComputedValue<LogTabData | undefined>,
  ): Promise<void> {
    this.clearLogs(tabId);

    return this.load(tabId, computedPod, logTabData);
  }
}
