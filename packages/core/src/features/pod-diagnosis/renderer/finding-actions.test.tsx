/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { Pod } from "@nibamot/kube-object";
import { fireEvent, screen } from "@testing-library/react";
import { computed } from "mobx";
import { describe, expect, it, vi } from "vitest";
import directoryForUserDataInjectable from "../../../common/app-paths/directory-for-user-data/directory-for-user-data.injectable";
import rendererExtensionsInjectable from "../../../extensions/renderer-extensions.injectable";
import getMaybeDetailsUrlInjectable from "../../../renderer/components/kube-detail-params/get-maybe-details-url.injectable";
import { renderFor } from "../../../renderer/components/test-utils/renderFor";
import { getDiForUnitTesting } from "../../../renderer/getDiForUnitTesting";
import storesAndApisCanBeCreatedInjectable from "../../../renderer/stores-apis-can-be-created.injectable";
import debugContainerDialogStateInjectable from "../../debug-containers/renderer/dialog-state.injectable";
import { FindingActions } from "./finding-actions";
import openContainerLogsInjectable from "./open-container-logs.injectable";

import type { DebugContainerDialogState } from "../../debug-containers/renderer/dialog-state";
import type { Finding } from "../common/diagnose-pod";

interface PodShape {
  nodeName?: string;
  volumes?: { name: string; persistentVolumeClaim?: { claimName: string } }[];
}

const makePod = ({ nodeName = "node-1", volumes = [] }: PodShape = {}) =>
  new Pod({
    apiVersion: "v1",
    kind: "Pod",
    metadata: {
      name: "api-0",
      namespace: "shop",
      uid: "api-0-uid",
      resourceVersion: "1",
      selfLink: "/api/v1/namespaces/shop/pods/api-0",
    },
    spec: { nodeName, containers: [{ name: "api", image: "api:1.0" }], volumes },
    status: { phase: "Running", conditions: [] },
  } as unknown as ConstructorParameters<typeof Pod>[0]);

const finding = (overrides: Partial<Finding>): Finding => ({
  kind: "crash-loop",
  severity: "error",
  container: "api",
  summary: "",
  details: [],
  events: [],
  ...overrides,
});

const renderActions = (pod: Pod, f: Finding, deleted = false) => {
  const openContainerLogs = vi.fn();
  const debugDialog = { open: vi.fn(), set: vi.fn() };
  const di = getDiForUnitTesting();

  di.override(directoryForUserDataInjectable, () => "/test-user-data");
  di.override(storesAndApisCanBeCreatedInjectable, () => true);
  di.override(
    getMaybeDetailsUrlInjectable,
    () =>
      (selfLink = "") =>
        `/details${selfLink}`,
  );
  di.override(rendererExtensionsInjectable, () => computed(() => []));
  di.override(openContainerLogsInjectable, () => openContainerLogs);
  di.override(debugContainerDialogStateInjectable, () => debugDialog as unknown as DebugContainerDialogState);

  const result = renderFor(di)(<FindingActions pod={pod} finding={f} deleted={deleted} />);

  return { ...result, openContainerLogs, debugDialog };
};

describe("FindingActions", () => {
  it("opens the logs of the previous instance of a crash-looping container", () => {
    const pod = makePod();
    const { openContainerLogs } = renderActions(pod, finding({ crashLogs: "previous" }));

    fireEvent.click(screen.getByTestId("pod-diagnosis-open-logs"));
    expect(openContainerLogs).toHaveBeenCalledWith(pod, "api", true);
  });

  it("opens the current logs of a container that is terminated between restarts", () => {
    const pod = makePod();
    const { openContainerLogs } = renderActions(pod, finding({ crashLogs: "current" }));

    fireEvent.click(screen.getByTestId("pod-diagnosis-open-logs"));
    expect(openContainerLogs).toHaveBeenCalledWith(pod, "api", false);
  });

  it("opens the debug dialog aimed at the failing container", () => {
    const pod = makePod();
    const { debugDialog } = renderActions(pod, finding({ kind: "probe-failure" }));

    fireEvent.click(screen.getByTestId("pod-diagnosis-debug"));
    expect(debugDialog.open).toHaveBeenCalledWith(pod);
    expect(debugDialog.set).toHaveBeenCalledWith("target", "api");
  });

  it("disables debugging a pod that is not on a node yet", () => {
    renderActions(makePod({ nodeName: "" }), finding({}));

    expect(screen.getByTestId("pod-diagnosis-debug")).toBeDisabled();
  });

  it("offers logs but not debugging for an init container", () => {
    renderActions(makePod(), finding({ initContainer: true }));

    expect(screen.getByTestId("pod-diagnosis-open-logs")).toBeInTheDocument();
    expect(screen.queryByTestId("pod-diagnosis-debug")).not.toBeInTheDocument();
  });

  it("offers neither logs nor debugging for a deleted pod", () => {
    const { container } = renderActions(makePod(), finding({ crashLogs: "previous" }), true);

    expect(container).toBeEmptyDOMElement();
  });

  it("still links the node of a deleted pod", () => {
    renderActions(makePod(), finding({ kind: "evicted" }), true);

    expect(screen.getByRole("link")).toHaveAttribute("href", "/details/api/v1/nodes/node-1");
  });

  it.each(["image-pull", "config-error"] as const)("offers nothing for a container that never started (%s)", (kind) => {
    const { container } = renderActions(makePod(), finding({ kind }));

    expect(container).toBeEmptyDOMElement();
  });

  it("links the pod's claims from a mount failure, each once", () => {
    const pod = makePod({
      volumes: [
        { name: "data", persistentVolumeClaim: { claimName: "data-api-0" } },
        { name: "data-again", persistentVolumeClaim: { claimName: "data-api-0" } },
        { name: "cache", persistentVolumeClaim: { claimName: "cache" } },
        { name: "config" },
      ],
    });

    renderActions(pod, finding({ kind: "mount-failure", container: undefined }));

    expect(screen.getByText(/Claims:/)).toBeInTheDocument();
    expect(screen.getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual([
      "/details/api/v1/namespaces/shop/persistentvolumeclaims/data-api-0",
      "/details/api/v1/namespaces/shop/persistentvolumeclaims/cache",
    ]);
  });

  it("links the node of an evicted pod", () => {
    renderActions(makePod({ nodeName: "node-7" }), finding({ kind: "evicted", container: undefined }));

    expect(screen.getByRole("link")).toHaveAttribute("href", "/details/api/v1/nodes/node-7");
  });

  it("offers nothing for a scheduling failure without claims", () => {
    const { container } = renderActions(makePod(), finding({ kind: "unschedulable", container: undefined }));

    expect(container).toBeEmptyDOMElement();
  });
});
