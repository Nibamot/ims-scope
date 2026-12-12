/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { Pod } from "@nibamot/kube-object";
import { screen, waitFor } from "@testing-library/react";
import { computed } from "mobx";
import { describe, expect, it, vi } from "vitest";
import directoryForUserDataInjectable from "../../../common/app-paths/directory-for-user-data/directory-for-user-data.injectable";
import rendererExtensionsInjectable from "../../../extensions/renderer-extensions.injectable";
import callForLogsInjectable from "../../../renderer/components/dock/logs/call-for-logs.injectable";
import { renderFor } from "../../../renderer/components/test-utils/renderFor";
import { getDiForUnitTesting } from "../../../renderer/getDiForUnitTesting";
import loadPreviousLogsInjectable, { lastChars, previousLogsMaxChars } from "./load-previous-logs.injectable";
import { PreviousLogs } from "./previous-logs";

import type { LoadPreviousLogs } from "./load-previous-logs.injectable";

const crashingPod = (name: string, restartCount: number, resourceVersion = "1") =>
  new Pod({
    apiVersion: "v1",
    kind: "Pod",
    metadata: {
      name,
      namespace: "shop",
      uid: `${name}-uid`,
      resourceVersion,
      selfLink: `/api/v1/namespaces/shop/pods/${name}`,
    },
    spec: { containers: [{ name: "api", image: "api:1.0" }] },
    status: {
      phase: "Running",
      podIP: "10.0.0.5",
      startTime: "2026-12-11T10:00:00Z",
      conditions: [],
      containerStatuses: [
        {
          name: "api",
          ready: false,
          restartCount,
          image: "api:1.0",
          imageID: "",
          state: { waiting: { reason: "CrashLoopBackOff", message: "" } },
          lastState: { terminated: { exitCode: 1, reason: "Error", startedAt: "", finishedAt: "" } },
        },
      ],
    },
  } as ConstructorParameters<typeof Pod>[0]);

const makeDi = () => {
  const di = getDiForUnitTesting();

  di.override(directoryForUserDataInjectable, () => "/test-user-data");
  di.override(rendererExtensionsInjectable, () => computed(() => []));

  return di;
};

const renderPreviousLogs = (loadPreviousLogs: LoadPreviousLogs, pod = crashingPod("api-0", 3)) => {
  const di = makeDi();

  di.override(loadPreviousLogsInjectable, () => loadPreviousLogs);

  return renderFor(di)(<PreviousLogs pod={pod} container="api" instance="previous" />);
};

describe("PreviousLogs", () => {
  it("shows the lines the previous container wrote", async () => {
    const load = vi.fn<LoadPreviousLogs>(async () => "starting\npanic: missing env DATABASE_URL");

    renderPreviousLogs(load);

    expect(await screen.findByTestId("pod-diagnosis-previous-logs")).toHaveTextContent(
      "panic: missing env DATABASE_URL",
    );
    expect(load).toHaveBeenCalledWith(expect.any(Pod), "api", "previous", expect.any(AbortSignal));
  });

  it("says so when there are no logs", async () => {
    renderPreviousLogs(async () => "");

    expect(await screen.findByText("The container wrote no logs.")).toBeInTheDocument();
  });

  it("shows why the logs could not be read", async () => {
    renderPreviousLogs(async () => {
      throw { message: 'previous terminated container "api" in pod "api-0" not found' };
    });

    expect(
      await screen.findByText(
        'The logs could not be read: previous terminated container "api" in pod "api-0" not found',
      ),
    ).toBeInTheDocument();
  });

  it("does not read the logs again for a watch update with the same restart count", async () => {
    const load = vi.fn<LoadPreviousLogs>(async () => "line");
    const { rerender } = renderPreviousLogs(load);

    await screen.findByTestId("pod-diagnosis-previous-logs");
    rerender(<PreviousLogs pod={crashingPod("api-0", 3, "2")} container="api" instance="previous" />);
    expect(load).toHaveBeenCalledTimes(1);

    rerender(<PreviousLogs pod={crashingPod("api-0", 4, "3")} container="api" instance="previous" />);
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
  });

  it("cancels the request when another pod is shown, and ignores its late answer", async () => {
    const signals: AbortSignal[] = [];
    const resolvers: ((logs: string) => void)[] = [];
    const load = vi.fn<LoadPreviousLogs>(
      (_pod, _container, _instance, signal) =>
        new Promise((resolve) => {
          signals.push(signal);
          resolvers.push(resolve);
        }),
    );
    const { rerender } = renderPreviousLogs(load);

    rerender(<PreviousLogs pod={crashingPod("api-1", 3)} container="api" instance="previous" />);
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
    expect(signals[0].aborted).toBe(true);
    expect(signals[1].aborted).toBe(false);

    resolvers[1]("from api-1");
    resolvers[0]("from api-0");

    expect(await screen.findByTestId("pod-diagnosis-previous-logs")).toHaveTextContent("from api-1");
    expect(screen.queryByText("from api-0")).not.toBeInTheDocument();
  });

  it("cancels the request when it is closed", () => {
    let signal: AbortSignal | undefined;
    const { unmount } = renderPreviousLogs((_pod, _container, _instance, s) => {
      signal = s;

      return new Promise(() => {});
    });

    unmount();
    expect(signal?.aborted).toBe(true);
  });
});

describe("loadPreviousLogs", () => {
  it("asks for the tail of the previous container and caps the size from the end", async () => {
    const di = makeDi();
    const callForLogs = vi.fn(async () => `${"x".repeat(previousLogsMaxChars)}\nlast line\n\n`);

    di.override(callForLogsInjectable, () => callForLogs);

    const signal = new AbortController().signal;
    const logs = await di.inject(loadPreviousLogsInjectable)(crashingPod("api-0", 3), "api", "previous", signal);

    expect(callForLogs).toHaveBeenCalledWith(
      { name: "api-0", namespace: "shop" },
      { container: "api", previous: true, tailLines: 30 },
      signal,
    );
    expect(logs).toBe("last line");
  });

  it("reads the current instance's logs when asked to", async () => {
    const di = makeDi();
    const callForLogs = vi.fn(async () => "crashed");

    di.override(callForLogsInjectable, () => callForLogs);
    await di.inject(loadPreviousLogsInjectable)(
      crashingPod("api-0", 3),
      "api",
      "current",
      new AbortController().signal,
    );

    expect(callForLogs).toHaveBeenCalledWith(
      expect.anything(),
      { container: "api", previous: false, tailLines: 30 },
      expect.anything(),
    );
  });

  it("fails when the node no longer has the container's logs", async () => {
    const di = makeDi();

    di.override(callForLogsInjectable, () => async () => "unable to retrieve container logs for docker://d96c905c3bc7");

    await expect(
      di.inject(loadPreviousLogsInjectable)(crashingPod("api-0", 3), "api", "previous", new AbortController().signal),
    ).rejects.toThrow("the container's logs are no longer kept on the node");
  });
});

describe("lastChars", () => {
  it("keeps short text and drops the partial first line of long text", () => {
    expect(lastChars("short", 10)).toBe("short");
    expect(lastChars("aaaa\nbbbb\ncc", 7)).toBe("cc");
    expect(lastChars("abcdefghij", 4)).toBe("ghij");
  });
});
