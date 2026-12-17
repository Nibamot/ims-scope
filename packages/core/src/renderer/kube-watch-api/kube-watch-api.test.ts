/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { observable, runInAction } from "mobx";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { KubeWatchApi } from "./kube-watch-api";

import type { Logger } from "@nibamot/logger";

import type { ClusterContext } from "../cluster-frame-context/cluster-frame-context";
import type { SubscribableStore } from "./kube-watch-api";

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("KubeWatchApi", () => {
  let context: { contextNamespaces: string[]; hasSelectedAll: boolean };
  let watchApi: KubeWatchApi;
  let watches: AbortSignal[];
  let loadAll: ReturnType<typeof vi.fn>;
  let store: SubscribableStore;

  beforeEach(() => {
    context = observable({ contextNamespaces: ["a"], hasSelectedAll: false });
    watchApi = new KubeWatchApi({
      clusterContext: context as unknown as ClusterContext,
      logger: { debug: vi.fn(), error: vi.fn() } as unknown as Logger,
    });
    watches = [];
    loadAll = vi.fn(async () => []);
    store = {
      api: { isNamespaced: true, apiBase: "/api/v1/pods", kind: "Pod" },
      loadAll,
      subscribe: ({ abortController } = {}) => {
        watches.push(abortController!.signal);

        return () => abortController!.abort();
      },
    } as SubscribableStore;
  });

  const running = () => watches.filter((signal) => !signal.aborted).length;

  it("loads and watches a store once for all its subscribers", async () => {
    watchApi.subscribeStores([store]);
    watchApi.subscribeStores([store]);
    await settle();

    expect(loadAll).toHaveBeenCalledTimes(1);
    expect(running()).toBe(1);
  });

  it("keeps watching until the last subscriber is gone, also when the first leaves first", async () => {
    const leaveFirst = watchApi.subscribeStores([store]);
    const leaveSecond = watchApi.subscribeStores([store]);

    await settle();
    leaveFirst();
    expect(running()).toBe(1);

    runInAction(() => {
      context.contextNamespaces = ["b"];
    });
    await settle();
    expect(loadAll).toHaveBeenLastCalledWith(expect.objectContaining({ namespaces: ["b"] }));
    expect(running()).toBe(1);

    leaveSecond();
    expect(running()).toBe(0);
  });

  it("starts again for a subscriber that comes after the last one left", async () => {
    watchApi.subscribeStores([store])();
    watchApi.subscribeStores([store]);
    await settle();

    expect(loadAll).toHaveBeenCalledTimes(2);
    expect(running()).toBe(1);
  });

  it("tells every subscriber that a load failed", async () => {
    const first = vi.fn();
    const second = vi.fn();

    loadAll.mockImplementation(async ({ onLoadFailure }) => {
      await settle();
      onLoadFailure("refused");
    });
    watchApi.subscribeStores([store], { onLoadFailure: first });
    watchApi.subscribeStores([store], { onLoadFailure: second });
    await settle();
    await settle();

    expect(first).toHaveBeenCalledWith("refused");
    expect(second).toHaveBeenCalledWith("refused");
  });

  it("loads again for a subscriber that comes after a failed load, and not after a good one", async () => {
    loadAll.mockResolvedValueOnce(undefined);
    watchApi.subscribeStores([store]);
    await settle();
    watchApi.subscribeStores([store]);
    await settle();
    expect(loadAll).toHaveBeenCalledTimes(2);

    watchApi.subscribeStores([store]);
    await settle();
    expect(loadAll).toHaveBeenCalledTimes(2);
    expect(running()).toBe(1);
  });

  it("watches given namespaces apart from the shared watch", async () => {
    watchApi.subscribeStores([store]);
    const leave = watchApi.subscribeStores([store], { namespaces: ["c"] });

    await settle();
    expect(running()).toBe(2);
    leave();
    expect(running()).toBe(1);
  });
});
