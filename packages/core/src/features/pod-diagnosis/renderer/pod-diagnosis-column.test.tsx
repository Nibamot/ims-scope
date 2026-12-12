/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { Pod } from "@nibamot/kube-object";
import { act, screen } from "@testing-library/react";
import { computed, runInAction } from "mobx";
import { describe, expect, it } from "vitest";
import directoryForUserDataInjectable from "../../../common/app-paths/directory-for-user-data/directory-for-user-data.injectable";
import rendererExtensionsInjectable from "../../../extensions/renderer-extensions.injectable";
import eventStoreInjectable from "../../../renderer/components/events/store.injectable";
import { getSorted } from "../../../renderer/components/table/sorting";
import { renderFor } from "../../../renderer/components/test-utils/renderFor";
import { getDiForUnitTesting } from "../../../renderer/getDiForUnitTesting";
import userPreferencesStateInjectable from "../../user-preferences/common/state.injectable";
import { diagnosisSortKey, findingLabel, PodDiagnosisCell } from "./pod-diagnosis-cell";
import podDiagnosisColumnInjectable from "./pod-diagnosis-column.injectable";

import type { PodContainerStatus } from "@nibamot/kube-object";

import type { EventStore } from "../../../renderer/components/events/store";
import type { Finding } from "../common/diagnose-pod";

const makePod = (name: string, containerStatuses: PodContainerStatus[], ready = false) =>
  new Pod({
    apiVersion: "v1",
    kind: "Pod",
    metadata: {
      name,
      namespace: "shop",
      uid: `${name}-uid`,
      resourceVersion: "1",
      selfLink: `/api/v1/namespaces/shop/pods/${name}`,
    },
    spec: { containers: containerStatuses.map(({ name, image }) => ({ name, image })) },
    status: {
      phase: "Running",
      conditions: [{ type: "Ready", status: ready ? "True" : "False", lastProbeTime: 0, lastTransitionTime: "" }],
      containerStatuses,
    },
  } as ConstructorParameters<typeof Pod>[0]);

const crashing = (name: string): PodContainerStatus => ({
  name,
  ready: false,
  restartCount: 5,
  image: `${name}:1.0`,
  imageID: "",
  state: { waiting: { reason: "CrashLoopBackOff", message: "" } },
  lastState: { terminated: { exitCode: 1, reason: "Error", startedAt: "", finishedAt: "2026-12-11T11:55:00Z" } },
});

const running = (name: string, ready: boolean): PodContainerStatus => ({
  name,
  ready,
  restartCount: 0,
  image: `${name}:1.0`,
  imageID: "",
  state: { running: { startedAt: "" } },
});

const crashLoopPod = makePod("api-0", [crashing("api"), crashing("sidecar")]);
const notReadyPod = makePod("web-0", [running("web", false)]);
const healthyPod = makePod("db-0", [running("db", true)], true);

const finding = (overrides: Partial<Finding>): Finding => ({
  kind: "crash-loop",
  severity: "error",
  summary: "",
  details: [],
  events: [],
  ...overrides,
});

const setUp = () => {
  const di = getDiForUnitTesting();

  di.override(directoryForUserDataInjectable, () => "/test-user-data");
  di.override(rendererExtensionsInjectable, () => computed(() => []));
  di.override(eventStoreInjectable, () => ({ getEventsByObject: () => [] }) as unknown as EventStore);

  const preferences = di.inject(userPreferencesStateInjectable);

  runInAction(() => {
    preferences.showPodDiagnosis = true;
  });

  return { di, preferences, column: di.inject(podDiagnosisColumnInjectable) };
};

describe("pod diagnosis column", () => {
  it("names the most serious problem and how many more there are", () => {
    const { di, column } = setUp();

    renderFor(di)(<>{column.content(crashLoopPod)}</>);

    const cell = screen.getByTestId("pod-diagnosis-cell");

    expect(cell).toHaveTextContent("Crash loop: api");
    expect(cell).toHaveTextContent("+1");
  });

  it("leaves the cell of a healthy pod empty", () => {
    const { di, column } = setUp();

    const { container } = renderFor(di)(<>{column.content(healthyPod)}</>);

    expect(container).toBeEmptyDOMElement();
  });

  it("empties the cells while the diagnosis is turned off", () => {
    const { di, column, preferences } = setUp();

    renderFor(di)(<>{column.content(crashLoopPod)}</>);
    expect(screen.getByTestId("pod-diagnosis-cell")).toBeInTheDocument();

    act(() => {
      runInAction(() => {
        preferences.showPodDiagnosis = false;
      });
    });
    expect(screen.queryByTestId("pod-diagnosis-cell")).not.toBeInTheDocument();
  });

  it("sorts errors before warnings, and healthy pods last", () => {
    const { column } = setUp();
    const pods = [healthyPod, notReadyPod, crashLoopPod];

    const sorted = getSorted(pods, column.sortingCallBack);

    expect(sorted.map((pod) => pod.getName())).toEqual(["api-0", "web-0", "db-0"]);
  });
});

describe("PodDiagnosisCell", () => {
  it("colours the cell by the severity of the first finding", () => {
    renderFor(getDiForUnitTesting())(
      <PodDiagnosisCell findings={[finding({ kind: "not-ready", severity: "warning" })]} />,
    );

    expect(screen.getByTestId("pod-diagnosis-cell").className).toMatch(/warning/);
    expect(screen.getByTestId("pod-diagnosis-cell")).toHaveTextContent("Not ready");
    expect(screen.getByTestId("pod-diagnosis-cell")).not.toHaveTextContent("+");
  });

  it("labels a finding with its container when it has one", () => {
    expect(findingLabel(finding({ kind: "oom-killed", container: "worker" }))).toBe("Out of memory: worker");
    expect(findingLabel(finding({ kind: "evicted" }))).toBe("Evicted");
  });

  it("sorts nothing found after any finding", () => {
    expect(diagnosisSortKey([])).toEqual([2, ""]);
    expect(diagnosisSortKey([finding({ severity: "warning", kind: "not-ready" })])).toEqual([1, "Not ready"]);
  });
});
