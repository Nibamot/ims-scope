/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { renderFor } from "../../../renderer/components/test-utils/renderFor";
import { getDiForUnitTesting } from "../../../renderer/getDiForUnitTesting";
import { ProblemTable } from "./problem-table";

import type { Problem } from "../common/problem";

const podProblem: Problem = {
  key: "Pod/shop/api/Crash loop: app",
  area: "workloads",
  severity: "error",
  kind: "Pod",
  namespace: "shop",
  name: "api",
  label: "Crash loop: app",
  summary: "The container app keeps crashing.",
  selfLink: "/api/v1/namespaces/shop/pods/api",
};

const apiServerProblem: Problem = {
  key: "API server//readyz/etcd",
  area: "components",
  severity: "error",
  kind: "API server",
  name: "etcd",
  label: "Check failing",
  summary: "The readiness check etcd fails.",
};

describe("ProblemTable", () => {
  it("says so when there are no problems", () => {
    renderFor(getDiForUnitTesting())(<ProblemTable problems={[]} onOpen={vi.fn()} testId="problems" />);

    expect(screen.getByTestId("problems-empty").textContent).toContain("No problems found.");
  });

  it("opens the details of an object's problem, and does nothing for a problem without one", () => {
    const onOpen = vi.fn();

    renderFor(getDiForUnitTesting())(
      <ProblemTable problems={[podProblem, apiServerProblem]} onOpen={onOpen} testId="problems" />,
    );
    const [podRow, apiServerRow] = screen.getAllByTestId("cluster-problem");

    expect(podRow.textContent).toContain("Crash loop: app");
    expect(podRow.textContent).toContain("The container app keeps crashing.");

    // Prevented, or the details drawer would take the click for one outside it and close at once
    expect(fireEvent.click(podRow)).toBe(false);
    fireEvent.click(apiServerRow);

    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledWith("/api/v1/namespaces/shop/pods/api");
  });
});
