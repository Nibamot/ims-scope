/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { ConfigMap, KubeEvent, Pod } from "@nibamot/kube-object";
import { screen, within } from "@testing-library/react";
import { computed } from "mobx";
import { expect, it, vi } from "vitest";
import directoryForUserDataInjectable from "../../../common/app-paths/directory-for-user-data/directory-for-user-data.injectable";
import rendererExtensionsInjectable from "../../../extensions/renderer-extensions.injectable";
import eventStoreInjectable from "../../../renderer/components/events/store.injectable";
import currentKubeObjectInDetailsInjectable from "../../../renderer/components/kube-object-details/current-kube-object-in-details.injectable";
import { renderFor } from "../../../renderer/components/test-utils/renderFor";
import { getDiForUnitTesting } from "../../../renderer/getDiForUnitTesting";
import subscribeStoresInjectable from "../../../renderer/kube-watch-api/subscribe-stores.injectable";
import loadPreviousLogsInjectable from "./load-previous-logs.injectable";
import { PodDiagnosis } from "./pod-diagnosis";

import type { KubeObject } from "@nibamot/kube-object";

import type { EventStore } from "../../../renderer/components/events/store";

const metadata = (name: string) => ({
  name,
  namespace: "shop",
  uid: `${name}-uid`,
  resourceVersion: "1",
  selfLink: `/api/v1/namespaces/shop/pods/${name}`,
});

const crashingPod = new Pod({
  apiVersion: "v1",
  kind: "Pod",
  metadata: metadata("api-0"),
  spec: { containers: [{ name: "api", image: "api:1.0" }] },
  status: {
    phase: "Running",
    conditions: [{ type: "Ready", status: "False", lastProbeTime: 0, lastTransitionTime: "" }],
    containerStatuses: [
      {
        name: "api",
        ready: false,
        restartCount: 14,
        image: "api:1.0",
        imageID: "",
        state: { waiting: { reason: "CrashLoopBackOff", message: "" } },
        lastState: {
          terminated: { exitCode: 1, reason: "Error", startedAt: "", finishedAt: "2026-12-11T11:55:00Z" },
        },
      },
    ],
  },
} as ConstructorParameters<typeof Pod>[0]);

const healthyPod = new Pod({
  apiVersion: "v1",
  kind: "Pod",
  metadata: metadata("api-1"),
  spec: { containers: [{ name: "api", image: "api:1.0" }] },
  status: {
    phase: "Running",
    conditions: [{ type: "Ready", status: "True", lastProbeTime: 0, lastTransitionTime: "" }],
    containerStatuses: [
      {
        name: "api",
        ready: true,
        restartCount: 0,
        image: "api:1.0",
        imageID: "",
        state: { running: { startedAt: "" } },
      },
    ],
  },
} as ConstructorParameters<typeof Pod>[0]);

const backOff = new KubeEvent({
  apiVersion: "v1",
  kind: "Event",
  metadata: { ...metadata("api-0.backoff"), selfLink: "/api/v1/namespaces/shop/events/api-0.backoff" },
  type: "Warning",
  reason: "BackOff",
  message: "Back-off restarting failed container api",
  count: 41,
  lastTimestamp: new Date(Date.now() - 3 * 60 * 1000).toISOString(),
  involvedObject: {
    kind: "Pod",
    name: "api-0",
    namespace: "shop",
    uid: "api-0-uid",
    apiVersion: "v1",
    fieldPath: "spec.containers{api}",
    resourceVersion: "1",
  },
} as ConstructorParameters<typeof KubeEvent>[0]);

const renderDiagnosis = (object: KubeObject, events: KubeEvent[] = [], deleted = false) => {
  const unsubscribe = vi.fn();
  const subscribeStores = vi.fn(() => unsubscribe);
  const getEventsByObject = vi.fn(() => events);
  const loadPreviousLogs = vi.fn(async () => "panic: missing env DATABASE_URL");
  const di = getDiForUnitTesting();

  di.override(directoryForUserDataInjectable, () => "/test-user-data");
  di.override(rendererExtensionsInjectable, () => computed(() => []));
  di.override(subscribeStoresInjectable, () => subscribeStores);
  di.override(eventStoreInjectable, () => ({ getEventsByObject }) as unknown as EventStore);
  di.override(loadPreviousLogsInjectable, () => loadPreviousLogs);
  di.override(currentKubeObjectInDetailsInjectable, () => ({
    value: computed(() => ({ object, deleted })),
    pending: computed(() => false),
    invalidate: () => {},
  }));

  const result = renderFor(di)(<PodDiagnosis object={object} />);

  return { ...result, subscribeStores, unsubscribe, getEventsByObject, loadPreviousLogs };
};

it("explains a crashing pod with its exit code, restarts, related warnings and last logs", async () => {
  const { subscribeStores, getEventsByObject, loadPreviousLogs } = renderDiagnosis(crashingPod, [backOff]);

  expect(screen.getByText("Diagnosis")).toBeInTheDocument();
  expect(screen.getByTestId("pod-diagnosis-crash-loop")).toHaveTextContent(
    'Container "api" keeps crashing: exit code 1 (Error).',
  );
  expect(screen.getByText("Restarted 14 times, last exit at 2026-12-11T11:55:00Z.")).toBeInTheDocument();

  const warnings = screen.getByRole("list", { name: "Related warnings" });

  expect(warnings).toHaveTextContent("BackOff");
  expect(warnings).toHaveTextContent("Back-off restarting failed container api");
  expect(warnings).toHaveTextContent("x41");
  expect(warnings).toHaveTextContent("ago");
  expect(getEventsByObject).toHaveBeenCalledWith(crashingPod);
  expect(subscribeStores).toHaveBeenCalledTimes(1);

  const crashLoop = screen.getByTestId("pod-diagnosis-crash-loop");

  expect(await within(crashLoop).findByTestId("pod-diagnosis-previous-logs")).toHaveTextContent(
    "panic: missing env DATABASE_URL",
  );
  expect(loadPreviousLogs).toHaveBeenCalledWith(crashingPod, "api", "previous", expect.any(AbortSignal));
});

it("keeps the findings of a deleted pod, without the logs and debug buttons", () => {
  renderDiagnosis(crashingPod, [backOff], true);

  expect(screen.getByTestId("pod-diagnosis-crash-loop")).toHaveTextContent('Container "api" keeps crashing');
  expect(screen.queryByTestId("pod-diagnosis-open-logs")).not.toBeInTheDocument();
  expect(screen.queryByTestId("pod-diagnosis-debug")).not.toBeInTheDocument();
});

it("shows nothing for a healthy pod", () => {
  const { container } = renderDiagnosis(healthyPod);

  expect(container).toBeEmptyDOMElement();
});

it("shows nothing for an object that is not a pod", () => {
  const configMap = new ConfigMap({
    apiVersion: "v1",
    kind: "ConfigMap",
    metadata: { ...metadata("settings"), selfLink: "/api/v1/namespaces/shop/configmaps/settings" },
  });
  const { container } = renderDiagnosis(configMap);

  expect(container).toBeEmptyDOMElement();
});

it("stops watching events when it is closed", () => {
  const { unmount, subscribeStores, unsubscribe } = renderDiagnosis(crashingPod);

  expect(unsubscribe).not.toHaveBeenCalled();
  unmount();
  expect(subscribeStores).toHaveBeenCalledTimes(1);
  expect(unsubscribe).toHaveBeenCalledTimes(1);
});
