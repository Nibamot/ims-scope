/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { act, screen } from "@testing-library/react";
import { computed, observable, runInAction } from "mobx";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import eventStoreInjectable from "../../../renderer/components/events/store.injectable";
import nodeStoreInjectable from "../../../renderer/components/nodes/store.injectable";
import persistentVolumeClaimStoreInjectable from "../../../renderer/components/storage-volume-claims/store.injectable";
import { renderFor } from "../../../renderer/components/test-utils/renderFor";
import daemonSetStoreInjectable from "../../../renderer/components/workloads-daemonsets/store.injectable";
import deploymentStoreInjectable from "../../../renderer/components/workloads-deployments/store.injectable";
import jobStoreInjectable from "../../../renderer/components/workloads-jobs/store.injectable";
import podStoreInjectable from "../../../renderer/components/workloads-pods/store.injectable";
import statefulSetStoreInjectable from "../../../renderer/components/workloads-statefulsets/store.injectable";
import { getDiForUnitTesting } from "../../../renderer/getDiForUnitTesting";
import subscribeStoresInjectable from "../../../renderer/kube-watch-api/subscribe-stores.injectable";
import { shouldShowResourceInjectionToken } from "../../cluster/showing-kube-resources/common/allowed-resources-injection-token";
import loadClusterComponentsInjectable from "./load-cluster-components.injectable";
import { ProblemCountBadge } from "./problem-count-badge";
import watchClusterProblemsInjectable, { countDelayMs } from "./watch-cluster-problems.injectable";

import type { SubscribableStore } from "../../../renderer/kube-watch-api/kube-watch-api";

const object = (kind: string, name: string, rest: object) => ({
  kind,
  selfLink: `/${kind}/${name}`,
  metadata: { name, namespace: kind === "Node" ? undefined : "shop" },
  getNs: () => "shop",
  ...rest,
});

describe("the problem count in the sidebar", () => {
  const nodes = observable.array<unknown>([], { deep: false });
  const statefulSets = observable.array<unknown>([], { deep: false });
  const allowed = observable.set(["nodes"]);
  const unsubscribe = vi.fn();
  const subscribeStores = vi.fn((_stores: SubscribableStore[]) => unsubscribe);
  let unmount: () => void;

  beforeEach(async () => {
    vi.useFakeTimers();
    const di = getDiForUnitTesting();
    const empty = { contextItems: [], getEventsByObject: () => [] };

    nodes.replace([
      object("Node", "worker", { status: { conditions: [{ type: "Ready", status: "False" }] } }),
      object("Node", "cordoned", { spec: { unschedulable: true } }),
    ]);
    di.unoverride(watchClusterProblemsInjectable);
    di.override(nodeStoreInjectable, () => ({ name: "nodes", items: nodes }) as never);
    di.override(statefulSetStoreInjectable, () => ({ name: "statefulsets", contextItems: statefulSets }) as never);

    for (const store of [
      podStoreInjectable,
      eventStoreInjectable,
      deploymentStoreInjectable,
      daemonSetStoreInjectable,
      jobStoreInjectable,
      persistentVolumeClaimStoreInjectable,
    ]) {
      di.override(store as typeof podStoreInjectable, () => ({ ...empty }) as never);
    }

    di.override(subscribeStoresInjectable, () => subscribeStores);
    di.override(shouldShowResourceInjectionToken, (_di, { apiName }) => computed(() => allowed.has(apiName)));
    di.override(loadClusterComponentsInjectable, () => async () => ({
      kubeSystem: { status: "forbidden" },
      readyz: { status: "forbidden" },
      certificateRequests: { status: "forbidden" },
    }));

    ({ unmount } = renderFor(di)(<ProblemCountBadge />));
    expect(screen.queryByTestId("cluster-problem-count")).toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(countDelayMs * 2));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("counts errors and warnings, follows changes, and goes away without problems", async () => {
    const badge = screen.getByTestId("cluster-problem-count");

    expect(badge).toHaveTextContent("2");
    expect(badge).toHaveAccessibleName("1 error, 1 warning");

    runInAction(() => {
      statefulSets.push(object("StatefulSet", "db", { spec: { replicas: 3 }, status: { readyReplicas: 1 } }));
    });
    await act(() => vi.advanceTimersByTimeAsync(countDelayMs));
    expect(badge).toHaveTextContent("3");

    runInAction(() => {
      nodes.clear();
      statefulSets.clear();
    });
    await act(() => vi.advanceTimersByTimeAsync(countDelayMs));
    expect(screen.queryByTestId("cluster-problem-count")).toBeNull();
  });

  it("watches only what the user may list, and stops when the sidebar goes", () => {
    const namesOfLastCall = () =>
      subscribeStores.mock.lastCall?.[0].map((store) => (store as never as { name: string }).name);

    expect(namesOfLastCall()).toEqual(["nodes"]);
    unsubscribe.mockClear();
    runInAction(() => allowed.add("statefulsets"));
    expect(namesOfLastCall()).toEqual(["nodes", "statefulsets"]);
    expect(unsubscribe).toHaveBeenCalledTimes(1);

    unmount();
    expect(unsubscribe).toHaveBeenCalledTimes(2);
  });
});
