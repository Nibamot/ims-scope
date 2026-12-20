/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { matchesTrafficFilter, parseTrafficFilter } from "./filter";

import type { TrafficEntry } from "../../../../common/terminal/pod-traffic";

const get: TrafficEntry = {
  id: 1,
  protocol: "HTTP/1",
  time: 0,
  client: { ip: "10.0.0.5", port: 40000 },
  server: { ip: "10.96.4.7", port: 8080 },
  method: "GET",
  path: "/api/orders?id=7",
  host: "orders.default.svc",
  status: 503,
  statusText: "Service Unavailable",
  durationMs: 120,
};

const lookup: TrafficEntry = {
  id: 2,
  protocol: "DNS",
  time: 0,
  client: { ip: "10.0.0.5", port: 53000 },
  server: { ip: "10.96.0.10", port: 53 },
  query: "orders.default.svc.cluster.local",
  queryType: "A",
  rcode: "NXDOMAIN",
};

const names: Record<string, string> = { "10.0.0.5": "frontend-7f9c", "10.96.4.7": "orders" };
const describeEndpoint = ({ ip }: { ip: string }) => names[ip] ?? ip;
const matches = (filter: string, entry = get) =>
  matchesTrafficFilter(entry, parseTrafficFilter(filter), describeEndpoint);

describe("traffic filter", () => {
  it("matches everything when empty", () => {
    expect(matches("")).toBe(true);
    expect(matches("   ")).toBe(true);
  });

  it("finds plain text anywhere, ignoring case", () => {
    expect(matches("ORDERS")).toBe(true);
    expect(matches("unavailable")).toBe(true);
    expect(matches("frontend")).toBe(true);
    expect(matches("10.96.4.7:8080")).toBe(true);
    expect(matches("payments")).toBe(false);
  });

  it("needs every word to match", () => {
    expect(matches("get orders")).toBe(true);
    expect(matches("get payments")).toBe(false);
  });

  it("compares numbers", () => {
    expect(matches("status>=500")).toBe(true);
    expect(matches("status<500")).toBe(false);
    expect(matches("status=503")).toBe(true);
    expect(matches("status!=503")).toBe(false);
    expect(matches("duration>100")).toBe(true);
    expect(matches("ms<100")).toBe(false);
  });

  it("matches a class of statuses", () => {
    expect(matches("status=5xx")).toBe(true);
    expect(matches("status=4xx")).toBe(false);
    expect(matches("status!=4xx")).toBe(true);
  });

  it("does not match a number an entry does not have, except with !=", () => {
    expect(matches("status>=0", lookup)).toBe(false);
    expect(matches("status!=200", lookup)).toBe(true);
  });

  it("compares and searches text fields", () => {
    expect(matches("method=get")).toBe(true);
    expect(matches("method!=get")).toBe(false);
    expect(matches("path~/api")).toBe(true);
    expect(matches("path=/api")).toBe(false);
    expect(matches("proto=dns", lookup)).toBe(true);
    expect(matches("query~cluster.local", lookup)).toBe(true);
  });

  it("matches an endpoint by its name or its address", () => {
    expect(matches("src=frontend")).toBe(true);
    expect(matches("dst=10.96.4.7")).toBe(true);
    expect(matches("to=orders")).toBe(true);
    expect(matches("dst!=orders")).toBe(false);
  });

  it("matches the pods a request was seen in", () => {
    const seen = { ...get, capturedIn: ["orders-0", "frontend-7f9c-x2"] };

    expect(matches("pod=orders-0", seen)).toBe(true);
    expect(matches("pod=frontend", seen)).toBe(true);
    expect(matches("pod!=orders-0", seen)).toBe(false);
    expect(matches("pod=orders-1", seen)).toBe(false);
    expect(matches("orders-0", seen)).toBe(true);
    expect(matches("pod=orders-0")).toBe(false);
  });

  it("matches connections by their state and how much they carried", () => {
    const connection: TrafficEntry = {
      id: 3,
      protocol: "TCP",
      time: 0,
      client: { ip: "10.0.0.5", port: 40001 },
      server: { ip: "10.96.4.7", port: 5432 },
      bytesSent: 600,
      bytesReceived: 900,
      connectionState: "reset by server",
    };

    expect(matches("proto=tcp", connection)).toBe(true);
    expect(matches("state~reset", connection)).toBe(true);
    expect(matches('"state=reset by server"', connection)).toBe(true);
    expect(matches("state=refused", connection)).toBe(false);
    expect(matches("bytes>=1500", connection)).toBe(true);
    expect(matches("bytes>1500", connection)).toBe(false);
    expect(matches("bytes>0")).toBe(false);
    expect(matches("reset", connection)).toBe(true);
  });

  it("reads what is not a known field as plain text", () => {
    expect(parseTrafficFilter("color=red path>3 status~5 x=")).toEqual([
      { text: "color=red" },
      { text: "path>3" },
      { text: "status~5" },
      { text: "x=" },
    ]);
  });

  it("keeps quoted words together", () => {
    expect(parseTrafficFilter('"service unavailable" get')).toEqual([{ text: "service unavailable" }, { text: "get" }]);
    expect(matches('"service unavailable"')).toBe(true);
  });
});
