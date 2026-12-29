/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Copyright (c) OpenLens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { disposer, isAbortError, noop, WrappedAbortController } from "@nibamot/utilities";
import { once } from "es-toolkit";
import { comparer, reaction } from "mobx";

import type { Logger } from "@nibamot/logger";
import type { Disposer } from "@nibamot/utilities";

import type {
  KubeObjectStoreLoadAllParams,
  KubeObjectStoreSubscribeParams,
} from "../../common/k8s-api/kube-object.store";
import type { ClusterContext } from "../cluster-frame-context/cluster-frame-context";

// Kubernetes watch-api client
// API: https://developer.mozilla.org/en-US/docs/Web/API/Streams_API/Using_readable_streams

type OnLoadFailure = (err: any) => void;

interface Subscriber {
  readonly onLoadFailure?: OnLoadFailure;
}

/** The one load and watch of a store that everything following the selected namespaces shares. */
interface SharedWatch {
  readonly subscribers: Set<Subscriber>;
  /** Whether the last load failed, in full or for one of the namespaces. */
  hasLoadFailed: () => boolean;
  restart: () => void;
  stop: () => void;
}

export interface KubeWatchSubscribeStoreOptions {
  /**
   * The namespaces to watch
   * @default all selected namespaces
   */
  namespaces?: string[];

  /**
   * A function that is called when listing fails. If set then blocks errors
   * from rejecting promises
   */
  onLoadFailure?: OnLoadFailure;
}

interface Dependencies {
  readonly clusterContext: ClusterContext;
  readonly logger: Logger;
}

export interface SubscribableStore {
  readonly api: {
    readonly isNamespaced: boolean;
    readonly apiBase: string;
    readonly kind: string;
    readonly apiVersionWithGroup?: string;
  };
  loadAll(opts?: KubeObjectStoreLoadAllParams): Promise<unknown>;
  subscribe(opts?: KubeObjectStoreSubscribeParams): Disposer;

  /**
   * The errors of the last load, as `KubeObjectStore.loadErrors` has them.
   * Optional, for a store of an extension's own that predates it.
   */
  readonly loadErrors?: readonly Error[];
}

export type SubscribeStores = (stores: SubscribableStore[], opts?: KubeWatchSubscribeStoreOptions) => Disposer;

export class KubeWatchApi {
  readonly #sharedWatches = new Map<SubscribableStore, SharedWatch>();

  constructor(private readonly dependencies: Dependencies) {}

  private async loadThenSubscribe(
    store: SubscribableStore,
    namespaces: string[],
    abortController: AbortController,
    onLoadFailure: OnLoadFailure | undefined,
  ) {
    const { signal } = abortController;

    try {
      const loaded = await store.loadAll({ namespaces, reqInit: { signal }, onLoadFailure });

      if (!signal.aborted) {
        store.subscribe({ onLoadFailure, abortController });
      }

      return loaded !== undefined;
    } catch (error) {
      if (!isAbortError(error)) {
        this.log(new Error("Loading stores has failed", { cause: error }), {
          meta: { store, namespaces },
        });
      }

      return false;
    }
  }

  private startSharedWatch(store: SubscribableStore, first: Subscriber): SharedWatch {
    const { clusterContext } = this.dependencies;
    const subscribers = new Set([first]);
    let controller = new AbortController();
    let loadFailed = false;

    const start = () => {
      controller.abort();
      controller = new AbortController();
      loadFailed = false;

      const { signal } = controller;
      const reportLoadFailure = (error: unknown) => {
        if (!signal.aborted) {
          loadFailed = true;
        }

        for (const { onLoadFailure } of [...subscribers]) {
          onLoadFailure?.(error);
        }
      };
      // Given only when someone handles failures: with it, a store keeps what it could load
      const handlesFailures = [...subscribers].some(({ onLoadFailure }) => onLoadFailure);

      void this.loadThenSubscribe(
        store,
        clusterContext.contextNamespaces ?? [],
        controller,
        handlesFailures ? reportLoadFailure : undefined,
      ).then((loaded) => {
        if (!loaded && !signal.aborted) {
          loadFailed = true;
        }
      });
    };

    /**
     * We don't want to wait because we want to start reacting to namespace
     * selection changes ASAP
     */
    start();

    const cancelReloading = store.api.isNamespaced
      ? reaction(
          // Note: must slice because reaction won't fire if it isn't there
          () => [clusterContext.contextNamespaces.slice(), clusterContext.hasSelectedAll] as const,
          ([namespaces, curSelectedAll], [prevNamespaces, prevSelectedAll]) => {
            if (curSelectedAll && prevSelectedAll) {
              const action = namespaces.length > prevNamespaces.length ? "created" : "deleted";

              return console.debug(
                `[KUBE-WATCH-API]: Not changing watch for ${store.api.apiBase} because a new namespace was ${action} but all namespaces are selected`,
              );
            }

            console.log(`[KUBE-WATCH-API]: changing watch ${store.api.apiBase}`, namespaces);
            start();
          },
          {
            equals: comparer.shallow,
          },
        )
      : noop;

    return {
      subscribers,
      hasLoadFailed: () => loadFailed,
      restart: start,
      stop: () => {
        cancelReloading();
        controller.abort();
      },
    };
  }

  /**
   * Follows the selected namespaces. A store is loaded and watched once however many subscribe to
   * it, and until the last of them is gone, whichever came first.
   */
  private joinSharedWatch(store: SubscribableStore, onLoadFailure: OnLoadFailure | undefined): Disposer {
    const subscriber: Subscriber = { onLoadFailure };
    let watch = this.#sharedWatches.get(store);

    if (!watch) {
      watch = this.startSharedWatch(store, subscriber);
      this.#sharedWatches.set(store, watch);
    } else {
      watch.subscribers.add(subscriber);

      if (watch.hasLoadFailed()) {
        // Opening a view tries again, and tells that view when it fails again
        watch.restart();
      }
    }

    const { subscribers, stop } = watch;

    this.dependencies.logger.debug(`[KUBE-WATCH-API]: ${store.api.apiBase} has ${subscribers.size} subscriber(s)`);

    return () => {
      subscribers.delete(subscriber);
      this.dependencies.logger.debug(`[KUBE-WATCH-API]: ${store.api.apiBase} has ${subscribers.size} subscriber(s)`);

      if (subscribers.size === 0) {
        this.#sharedWatches.delete(store);
        stop();
      }
    };
  }

  subscribeStores: SubscribeStores = (stores, { namespaces, onLoadFailure } = {}) => {
    const parent = new AbortController();
    const unsubscribe = disposer(
      ...stores.map((store) => {
        if (!namespaces) {
          return this.joinSharedWatch(store, onLoadFailure);
        }

        void this.loadThenSubscribe(store, namespaces, new WrappedAbortController(parent), onLoadFailure);

        return noop;
      }),
    );

    // unsubscribe
    return once(() => {
      parent.abort();
      unsubscribe();
    });
  };

  protected log(message: any, meta: any) {
    const log = message instanceof Error ? this.dependencies.logger.error : this.dependencies.logger.debug;

    log("[KUBE-WATCH-API]:", message, {
      time: new Date().toLocaleString(),
      ...meta,
    });
  }
}
