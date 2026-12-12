/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { EventEmitter } from "node:events";
import { waitForSquirrel } from "./wait-for-squirrel";

describe("waitForSquirrel", () => {
  let squirrel: EventEmitter;

  beforeEach(() => {
    vi.useFakeTimers();
    squirrel = new EventEmitter();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("resolves once Squirrel has staged the update", async () => {
    const { staged } = waitForSquirrel(squirrel, 1000);

    squirrel.emit("update-downloaded");

    await expect(staged).resolves.toBeUndefined();
    expect(squirrel.listenerCount("update-downloaded")).toBe(0);
    expect(squirrel.listenerCount("error")).toBe(0);
  });

  it("rejects when Squirrel refuses the update", async () => {
    const { staged } = waitForSquirrel(squirrel, 1000);

    squirrel.emit("error", new Error("Code signature did not pass validation"));

    await expect(staged).rejects.toThrow("Code signature did not pass validation");
    expect(squirrel.listenerCount("update-downloaded")).toBe(0);
    expect(squirrel.listenerCount("error")).toBe(0);
  });

  it("rejects when Squirrel never answers", async () => {
    const { staged } = waitForSquirrel(squirrel, 60_000);
    const rejected = expect(staged).rejects.toThrow("did not stage the update within 60 seconds");

    vi.advanceTimersByTime(60_000);

    await rejected;
    expect(squirrel.listenerCount("error")).toBe(0);
  });

  it("stops listening when cancelled", () => {
    const { cancel } = waitForSquirrel(squirrel, 1000);

    cancel();

    expect(squirrel.listenerCount("update-downloaded")).toBe(0);
    expect(squirrel.listenerCount("error")).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});
