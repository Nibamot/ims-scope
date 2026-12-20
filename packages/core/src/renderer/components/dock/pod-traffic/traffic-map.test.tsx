/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import "@testing-library/jest-dom/vitest";

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { buildServiceMap } from "./service-map";
import { TrafficMap } from "./traffic-map";

import type { TrafficEntry } from "../../../../common/terminal/pod-traffic";
import type { EndpointName } from "./endpoint-names.injectable";

const names = new Map<string, EndpointName>([
  ["10.0.0.1", { kind: "Pod", name: "client-a", namespace: "shop", workload: { kind: "Deployment", name: "client" } }],
  ["10.96.0.5", { kind: "Service", name: "web", namespace: "shop" }],
]);

const entry = (id: number, status: number): TrafficEntry => ({
  id,
  protocol: "HTTP/1",
  time: 0,
  client: { ip: "10.0.0.1", port: 40000 + id },
  server: { ip: "10.96.0.5", port: 80 },
  method: "GET",
  path: "/",
  status,
  durationMs: 4,
  capturedIn: ["client-a"],
});

describe("<TrafficMap />", () => {
  const map = buildServiceMap([entry(1, 200), entry(2, 500), entry(3, 200)], names);

  it("draws a box for each side and labels the arrow with how its requests went", () => {
    render(<TrafficMap map={map} onSelect={() => {}} />);

    expect(screen.getByTestId("traffic-map-node-Deployment/shop/client")).toHaveTextContent("client");
    expect(screen.getByTestId("traffic-map-node-Service/shop/web")).toHaveTextContent("3 in, 1 failed");
    expect(screen.getByRole("button", { name: "3 requests · 1 failed · 4 ms" })).toBeInTheDocument();
  });

  it("narrows the list to an arrow's or a box's requests", async () => {
    const onSelect = vi.fn();

    render(<TrafficMap map={map} onSelect={onSelect} />);
    await userEvent.click(screen.getByRole("button", { name: "3 requests · 1 failed · 4 ms" }));
    await userEvent.click(screen.getByTestId("traffic-map-node-Service/shop/web"));

    expect(onSelect.mock.calls).toEqual([
      [{ from: "Deployment/shop/client", to: "Service/shop/web", label: "client → web" }],
      [{ node: "Service/shop/web", label: "Service web" }],
    ]);
  });

  it("labels an arrow with its connections, apart from its requests", () => {
    const connection = (id: number): TrafficEntry => ({
      ...entry(id, 0),
      protocol: "TCP",
      method: undefined,
      status: undefined,
      durationMs: 1000,
      connectionState: "closed",
    });

    const { unmount } = render(
      <TrafficMap map={buildServiceMap([connection(1), connection(2)], names)} onSelect={() => {}} />,
    );

    expect(screen.getByRole("button", { name: "2 connections" })).toBeInTheDocument();
    unmount();

    render(<TrafficMap map={buildServiceMap([entry(1, 200), connection(2)], names)} onSelect={() => {}} />);

    expect(screen.getByRole("button", { name: "1 request · 1 connection · 4 ms" })).toBeInTheDocument();
  });

  it("says when there is nothing to draw", () => {
    render(<TrafficMap map={buildServiceMap([], names)} onSelect={() => {}} />);

    expect(screen.getByText("No traffic to draw yet.")).toBeInTheDocument();
  });
});
