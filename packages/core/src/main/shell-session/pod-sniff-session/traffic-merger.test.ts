/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { TrafficMerger } from "./traffic-merger";

import type { TrafficEntry } from "../../../common/terminal/pod-traffic";

const t0 = 1_766_000_000_000;

/** A GET from 10.0.0.1:40000 to the Service at 10.96.0.10, as the client pod sees it. */
const request = (id: number, override: Partial<TrafficEntry> = {}): TrafficEntry => ({
  id,
  protocol: "HTTP/1",
  time: t0,
  client: { ip: "10.0.0.1", port: 40000 },
  server: { ip: "10.96.0.10", port: 80 },
  method: "GET",
  path: "/orders",
  ...override,
});

describe("TrafficMerger", () => {
  it("lists the entries of several pods with ids of its own", () => {
    const merger = new TrafficMerger();

    merger.add("api-a", [request(1)]);
    merger.add("api-b", [request(1, { client: { ip: "10.0.0.2", port: 40000 } })]);

    const { entries } = merger.takeChanges();

    expect(entries.map((entry) => [entry.id, entry.capturedIn])).toEqual([
      [1, ["api-a"]],
      [2, ["api-b"]],
    ]);
  });

  it("makes one entry of a request that two of the pods saw", () => {
    const merger = new TrafficMerger();

    // The client pod sees the Service's address, the server pod its own.
    merger.add("client", [request(7)]);
    merger.add("server", [request(3, { time: t0 + 2, server: { ip: "10.0.0.9", port: 8080 } })]);

    const { entries } = merger.snapshot();

    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ id: 1, capturedIn: ["client", "server"], server: { ip: "10.96.0.10" } });
  });

  it("makes one entry of a connection, or a ping, that two of the pods saw", () => {
    const merger = new TrafficMerger();
    const connection = { protocol: "TCP", method: undefined, path: undefined, bytesSent: 30 } as const;
    const ping = {
      protocol: "ICMP",
      method: undefined,
      path: undefined,
      client: { ip: "10.0.0.1", port: 0 },
      icmpMessage: "ping (id 7, seq 1)",
    } as const;

    merger.add("client", [request(1, connection), request(2, ping)]);
    merger.add("server", [
      request(5, { ...connection, time: t0 + 1, server: { ip: "10.0.0.9", port: 5432 } }),
      request(6, { ...ping, time: t0 + 1 }),
      // Another connection of the same client, from another port.
      request(7, { ...connection, client: { ip: "10.0.0.1", port: 40001 } }),
    ]);

    expect(merger.snapshot().entries.map((entry) => [entry.protocol, entry.capturedIn])).toEqual([
      ["TCP", ["client", "server"]],
      ["ICMP", ["client", "server"]],
      ["TCP", ["server"]],
    ]);
  });

  it("fills a merged entry from the second pod only where the first lacks something", () => {
    const merger = new TrafficMerger();

    merger.add("client", [request(1)]);
    merger.add("server", [request(1, { status: 200, statusText: "OK", durationMs: 3 })]);
    merger.takeChanges();
    // The client pod's own response comes later, and wins.
    merger.add("client", [request(1, { status: 200, statusText: "OK", durationMs: 5 })]);
    merger.add("server", [request(1, { status: 500, durationMs: 1 })]);

    expect(merger.takeChanges().entries).toEqual([
      expect.objectContaining({ id: 1, status: 200, durationMs: 5, capturedIn: ["client", "server"] }),
    ]);
  });

  it("keeps apart the requests that only look alike", () => {
    const merger = new TrafficMerger();

    merger.add("a", [
      request(1),
      // the same pod again: a second request on the same connection
      request(2, { time: t0 + 10 }),
    ]);
    merger.add("b", [
      // too late to be the same request
      request(1, { time: t0 + 5000 }),
      // another path
      request(2, { path: "/users" }),
      // another client port
      request(3, { client: { ip: "10.0.0.1", port: 40001 } }),
    ]);

    expect(merger.size).toBe(5);
  });

  it("pairs each of a pod's repeated requests with one of the other's", () => {
    const merger = new TrafficMerger();

    merger.add("client", [request(1), request(2, { time: t0 + 100 })]);
    merger.add("server", [request(1, { time: t0 + 1 }), request(2, { time: t0 + 101 })]);

    expect(merger.snapshot().entries.map((entry) => [entry.time - t0, entry.capturedIn])).toEqual([
      [0, ["client", "server"]],
      [100, ["client", "server"]],
    ]);
  });

  it("does not merge responses whose request was not seen", () => {
    const merger = new TrafficMerger();
    const response = { method: undefined, path: undefined, status: 200 };

    merger.add("a", [request(1, response)]);
    merger.add("b", [request(1, response)]);

    expect(merger.size).toBe(2);
  });

  it("drops the oldest entries beyond its limit, and forgets them", () => {
    const merger = new TrafficMerger({ maxEntries: 2 });

    merger.add("a", [request(1), request(2, { path: "/2" }), request(3, { path: "/3" })]);

    expect(merger.snapshot()).toMatchObject({ dropped: 1, entries: [{ path: "/2" }, { path: "/3" }] });

    // An update of the dropped one does not bring it back.
    merger.add("a", [request(1, { status: 200 })]);
    // Nor can a duplicate join it.
    merger.add("b", [request(1)]);

    expect(merger.snapshot().entries.map((entry) => [entry.path, entry.capturedIn])).toEqual([
      ["/3", ["a"]],
      ["/orders", ["b"]],
    ]);
  });

  it("starts over when cleared", () => {
    const merger = new TrafficMerger();

    merger.add("a", [request(1)]);
    merger.clear();
    merger.add("b", [request(1)]);

    expect(merger.snapshot()).toEqual({
      reset: true,
      dropped: 0,
      entries: [expect.objectContaining({ id: 2, capturedIn: ["b"] })],
    });
  });
});
