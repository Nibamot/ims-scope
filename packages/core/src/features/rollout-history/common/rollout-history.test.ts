/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { describe, expect, it } from "vitest";
import {
  buildRollbackPatch,
  controllerRevisions,
  deploymentRevisions,
  diffHunks,
  diffLines,
  templateImages,
} from "./rollout-history";

import type { ReplicaSetLike } from "./rollout-history";

const owner = (uid: string) => [{ uid, controller: true }];

const replicaSet = (name: string, revision: string | undefined, image: string, uid = "dep"): ReplicaSetLike => ({
  metadata: {
    name,
    creationTimestamp: "2026-12-01T00:00:00Z",
    ownerReferences: owner(uid),
    annotations: {
      ...(revision ? { "deployment.kubernetes.io/revision": revision } : {}),
      "kubernetes.io/change-cause": `set ${image}`,
      "deployment.kubernetes.io/desired-replicas": "2",
    },
  },
  spec: {
    template: {
      metadata: { labels: { app: "web", "pod-template-hash": "abc" } },
      spec: { containers: [{ name: "app", image }] },
    },
  },
  status: { replicas: revision === "3" ? 2 : 0 },
});

describe("deploymentRevisions", () => {
  it("lists the owned ReplicaSets with a revision, newest first, without the hash label", () => {
    const revisions = deploymentRevisions("dep", [
      replicaSet("web-1", "1", "app:1"),
      replicaSet("web-3", "3", "app:3"),
      replicaSet("other", "2", "app:2", "someone-else"),
      replicaSet("web-x", undefined, "app:x"),
      replicaSet("web-2", "2", "app:2"),
    ]);

    expect(revisions.map(({ revision, name }) => [revision, name])).toEqual([
      [3, "web-3"],
      [2, "web-2"],
      [1, "web-1"],
    ]);
    expect(revisions[0].template.metadata?.labels).toEqual({ app: "web" });
    expect(revisions[0].replicas).toBe(2);
    expect(revisions[0].changeCause).toBe("set app:3");
  });
});

describe("controllerRevisions", () => {
  it("reads the template out of the revision's patch", () => {
    const revisions = controllerRevisions("sts", [
      {
        metadata: { name: "db-1", ownerReferences: owner("sts") },
        revision: 1,
        data: {
          spec: {
            template: {
              $patch: "replace",
              metadata: { labels: { app: "db" } },
              spec: { containers: [{ name: "db", image: "db:1" }] },
            },
          },
        },
      },
      { metadata: { name: "db-2", ownerReferences: owner("sts") }, revision: 2, data: {} },
      { metadata: { name: "x-1", ownerReferences: owner("other") }, revision: 5, data: {} },
    ]);

    expect(revisions.map(({ revision }) => revision)).toEqual([2, 1]);
    expect(revisions[1].template).toEqual({
      metadata: { labels: { app: "db" } },
      spec: { containers: [{ name: "db", image: "db:1" }] },
    });
    expect(buildRollbackPatch(revisions[1])).toEqual({
      strategy: "strategic",
      patch: {
        spec: {
          template: {
            $patch: "replace",
            metadata: { labels: { app: "db" } },
            spec: { containers: [{ name: "db", image: "db:1" }] },
          },
        },
      },
    });
  });
});

describe("buildRollbackPatch for a Deployment", () => {
  it("replaces the template and takes the ReplicaSet's annotations, keeping the Deployment's own", () => {
    const [revision] = deploymentRevisions("dep", [replicaSet("web-1", "1", "app:1")]);

    expect(
      buildRollbackPatch(revision, {
        "deployment.kubernetes.io/revision": "4",
        "kubernetes.io/change-cause": "set app:4",
        "team/owner": "payments",
      }),
    ).toEqual({
      strategy: "json",
      patch: [
        { op: "replace", path: "/spec/template", value: revision.template },
        {
          op: "replace",
          path: "/metadata/annotations",
          value: { "deployment.kubernetes.io/revision": "4", "kubernetes.io/change-cause": "set app:1" },
        },
      ],
    });
  });
});

describe("templateImages", () => {
  it("lists init containers first", () => {
    expect(
      templateImages({
        spec: { initContainers: [{ name: "init", image: "i:1" }], containers: [{ name: "app", image: "a:1" }] },
      }),
    ).toEqual([
      { name: "init", image: "i:1", init: true },
      { name: "app", image: "a:1", init: false },
    ]);
  });
});

describe("diffLines", () => {
  it("marks removed and added lines", () => {
    expect(diffLines("a\nb\nc\n", "a\nx\nc\n")).toEqual([
      { type: "same", text: "a" },
      { type: "removed", text: "b" },
      { type: "added", text: "x" },
      { type: "same", text: "c" },
    ]);
  });

  it("keeps context around changes and marks what it leaves out", () => {
    const before = Array.from({ length: 20 }, (_, i) => `line ${i}`).join("\n");
    const after = before.replace("line 10", "changed");
    const hunks = diffHunks(diffLines(before, after), 1);

    expect(hunks).toEqual([
      undefined,
      { type: "same", text: "line 9" },
      { type: "removed", text: "line 10" },
      { type: "added", text: "changed" },
      { type: "same", text: "line 11" },
      undefined,
    ]);
  });
});
