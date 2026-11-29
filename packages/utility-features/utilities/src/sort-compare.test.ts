/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { compareNaturally, Ordering, sortCompare } from "./sort-compare";

describe("sortCompare", () => {
  it("sorts names with numbers by the value of the number", () => {
    expect(["job-10", "job-2", "job-1"].sort(sortCompare)).toEqual(["job-1", "job-2", "job-10"]);
  });

  it("sorts lowercase and uppercase letters together", () => {
    expect(["beta", "Alpha", "alpha", "Gamma"].sort(sortCompare)).toEqual(["Alpha", "alpha", "beta", "Gamma"]);
  });

  it("still compares numbers by value", () => {
    expect(sortCompare(9, 10)).toBe(Ordering.LESS);
    expect(sortCompare(10, 10)).toBe(Ordering.EQUAL);
  });

  it("sorts null and undefined after every value", () => {
    expect([undefined, "b", null, "a"].sort(sortCompare)).toEqual(["a", "b", null, undefined]);
    expect(sortCompare(undefined, null)).toBe(Ordering.EQUAL);
  });
});

describe("compareNaturally", () => {
  it("is equal only for identical strings", () => {
    expect(compareNaturally("pod", "pod")).toBe(Ordering.EQUAL);
    expect(compareNaturally("Pod", "pod")).not.toBe(Ordering.EQUAL);
    expect(compareNaturally("Pod", "pod")).toBe(-compareNaturally("pod", "Pod"));
  });
});
