/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { Deployment } from "@nibamot/kube-object";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { RolloutHistoryDialogState } from "./dialog-state";

import type { Revision } from "../common/rollout-history";
import type { RolloutHistoryDependencies } from "./dialog-state";

const revision = (number: number, image: string): Revision => ({
  revision: number,
  name: `web-${number}`,
  createdAt: undefined,
  changeCause: undefined,
  template: { metadata: { labels: { app: "web" } }, spec: { containers: [{ name: "app", image }] } },
  replicas: 0,
  source: { kind: "ReplicaSet", annotations: { "deployment.kubernetes.io/revision": String(number) } },
});

const testDeployment = (paused = false) =>
  new Deployment({
    apiVersion: "apps/v1",
    kind: "Deployment",
    metadata: {
      uid: "dep-uid",
      name: "web",
      namespace: "team",
      resourceVersion: "1",
      selfLink: "/apis/apps/v1/namespaces/team/deployments/web",
      annotations: { "deployment.kubernetes.io/revision": "3" },
    },
    spec: { paused, revisionHistoryLimit: 10, template: { spec: { containers: [{ name: "app", image: "app:3" }] } } },
  } as unknown as ConstructorParameters<typeof Deployment>[0]);

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("rollout history dialog", () => {
  let dependencies: { [K in keyof RolloutHistoryDependencies]: ReturnType<typeof vi.fn> };
  let state: RolloutHistoryDialogState;

  beforeEach(() => {
    dependencies = {
      listRevisions: vi.fn().mockResolvedValue([revision(3, "app:3"), revision(2, "app:2"), revision(1, "app:1")]),
      patch: vi.fn().mockResolvedValue(undefined),
      notifySuccess: vi.fn(),
    };
    state = new RolloutHistoryDialogState(dependencies as unknown as RolloutHistoryDependencies);
  });

  it("selects the revision before the current one, like kubectl rollout undo", async () => {
    state.open(testDeployment());
    expect(state.loading).toBe(true);
    await flush();

    expect(dependencies.listRevisions).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "Deployment", name: "web", namespace: "team", uid: "dep-uid" }),
    );
    expect(state.loading).toBe(false);
    expect(state.current?.revision).toBe(3);
    expect(state.selected).toBe(2);
    expect(state.canRollBack).toBe(true);
    expect(state.diff.filter(({ type }) => type !== "same")).toEqual([
      { type: "removed", text: "      image: app:3" },
      { type: "added", text: "      image: app:2" },
    ]);
  });

  it("rolls back to the selected revision and closes", async () => {
    state.open(testDeployment());
    await flush();
    state.select(1);
    await state.rollBack();

    expect(dependencies.patch).toHaveBeenCalledWith(
      expect.objectContaining({ name: "web" }),
      expect.objectContaining({
        strategy: "json",
        patch: expect.arrayContaining([
          { op: "replace", path: "/spec/template", value: revision(1, "app:1").template },
        ]),
      }),
    );
    expect(dependencies.notifySuccess).toHaveBeenCalledWith("Rolling back Deployment web to revision 1.");
    expect(state.isOpen).toBe(false);
  });

  it("does not roll back to the current revision", async () => {
    state.open(testDeployment());
    await flush();
    state.select(3);

    expect(state.canRollBack).toBe(false);
    expect(state.blocker).toBe("Revision 3 is the one running now.");
  });

  it("does not roll back a paused Deployment", async () => {
    state.open(testDeployment(true));
    await flush();

    expect(state.canRollBack).toBe(false);
    expect(state.blocker).toMatch(/is paused/);
  });

  it("does not roll back to a revision with the same template", async () => {
    dependencies.listRevisions.mockResolvedValue([revision(3, "app:1"), revision(2, "app:1")]);
    state.open(testDeployment());
    await flush();

    expect(state.blocker).toBe("Revision 2 has the same pod template as the current one.");
  });

  it("shows why the history could not be read", async () => {
    dependencies.listRevisions.mockRejectedValue(new Error("forbidden"));
    state.open(testDeployment());
    await flush();

    expect(state.error).toBe("Could not read the rollout history: forbidden");
    expect(state.loading).toBe(false);
  });

  it("keeps the dialog open with the error when the rollback fails", async () => {
    dependencies.patch.mockRejectedValue(new Error("conflict"));
    state.open(testDeployment());
    await flush();
    await state.rollBack();

    expect(state.isOpen).toBe(true);
    expect(state.error).toBe("Could not roll back: conflict");
    expect(state.rollingBack).toBe(false);
  });
});
