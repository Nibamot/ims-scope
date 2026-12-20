/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import {
  formatBodySize,
  formatDuration,
  formatEndpoint,
  formatRequest,
  formatResult,
  formatTitle,
  outcomeOf,
  prettyBody,
} from "./format";

import type { TrafficEntry } from "../../../../common/terminal/pod-traffic";
import type { EndpointName } from "./endpoint-names.injectable";

const base = { id: 1, time: 0, client: { ip: "10.0.0.5", port: 40000 }, server: { ip: "10.96.4.7", port: 80 } };

describe("traffic formatting", () => {
  const names = new Map<string, EndpointName>([
    ["10.0.0.5", { kind: "Pod", name: "frontend-7f9c", namespace: "shop" }],
    ["10.96.4.7", { kind: "Service", name: "orders", namespace: "shop" }],
  ]);

  it("names known endpoints and keeps the port", () => {
    expect(formatEndpoint(base.client, names)).toBe("frontend-7f9c:40000");
    expect(formatEndpoint(base.server, names)).toBe("orders (Service):80");
    expect(formatEndpoint({ ip: "fd00::1", port: 53 }, names)).toBe("[fd00::1]:53");
  });

  it("says what was asked and how it was answered", () => {
    const get: TrafficEntry = {
      ...base,
      protocol: "HTTP/1",
      method: "GET",
      path: "/a",
      status: 503,
      statusText: "Busy",
    };
    const lookup: TrafficEntry = {
      ...base,
      protocol: "DNS",
      query: "orders",
      queryType: "A",
      rcode: "NOERROR",
      answers: ["10.96.4.7"],
    };

    expect([formatRequest(get), formatResult(get)]).toEqual(["GET /a", "503 Busy"]);
    expect([formatRequest(lookup), formatResult(lookup)]).toEqual(["A orders", "10.96.4.7"]);
    expect(formatResult({ ...lookup, answers: [], rcode: "NXDOMAIN" })).toBe("NXDOMAIN");
    expect(formatRequest({ ...base, protocol: "HTTP/2", path: "/b" })).toBe("(request not captured) /b");
  });

  it("marks failures, but not the search-domain misses of cluster DNS", () => {
    const http: TrafficEntry = { ...base, protocol: "HTTP/2", method: "POST" };
    const dns: TrafficEntry = { ...base, protocol: "DNS", query: "x" };

    expect(outcomeOf(http)).toBe("pending");
    expect(outcomeOf({ ...http, status: 200 })).toBe("ok");
    expect(outcomeOf({ ...http, status: 404 })).toBe("error");
    expect(outcomeOf({ ...http, status: 200, responseHeaders: [["grpc-status", "14"]] })).toBe("error");
    expect(outcomeOf({ ...http, status: 200, responseHeaders: [["grpc-status", "0"]] })).toBe("ok");
    expect(outcomeOf({ ...dns, rcode: "NXDOMAIN" })).toBe("ok");
    expect(outcomeOf({ ...dns, rcode: "SERVFAIL" })).toBe("error");
  });

  it("says how much a connection carried each way, and how it stands or ended", () => {
    const tcp: TrafficEntry = {
      ...base,
      protocol: "TCP",
      bytesSent: 300,
      bytesReceived: 2048,
      connectionState: "closed",
    };
    const udp: TrafficEntry = { ...base, protocol: "UDP", bytesSent: 10, bytesReceived: 0 };

    expect([formatTitle(tcp), formatRequest(tcp), formatResult(tcp)]).toEqual([
      "TCP connection",
      "300 B sent, 2.0 KB back",
      "closed",
    ]);
    expect([formatTitle(udp), formatRequest(udp), formatResult(udp)]).toEqual(["UDP flow", "10 B sent, 0 B back", ""]);
    expect(outcomeOf(tcp)).toBe("ok");
    expect(outcomeOf({ ...tcp, connectionState: "open" })).toBe("pending");
    expect(outcomeOf({ ...tcp, connectionState: "refused" })).toBe("error");
    expect(outcomeOf({ ...tcp, connectionState: "no answer" })).toBe("error");
    expect(outcomeOf({ ...tcp, connectionState: "reset by server" })).toBe("none");
    expect(outcomeOf(udp)).toBe("none");
  });

  it("says what an ICMP message is, and whether a ping was answered", () => {
    const ping: TrafficEntry = { ...base, protocol: "ICMP", icmpMessage: "ping (id 7, seq 1)" };
    const error: TrafficEntry = { ...base, protocol: "ICMP", icmpMessage: "port unreachable", reportedBy: "10.0.0.9" };

    expect([formatRequest(ping), formatResult(ping), outcomeOf(ping)]).toEqual(["ping (id 7, seq 1)", "", "pending"]);
    expect([formatResult({ ...ping, replied: true }), outcomeOf({ ...ping, replied: true })]).toEqual([
      "answered",
      "ok",
    ]);
    expect([formatResult({ ...ping, replied: false }), outcomeOf({ ...ping, replied: false })]).toEqual([
      "no answer",
      "error",
    ]);
    expect([formatRequest(error), formatResult(error), outcomeOf(error)]).toEqual([
      "port unreachable",
      "reported by 10.0.0.9",
      "error",
    ]);
    expect(formatResult({ ...error, reportedBy: "10.96.4.7" }, names)).toBe("reported by orders");
  });

  it("shows durations in a readable unit", () => {
    expect([0.4, 12.6, 1534].map(formatDuration)).toEqual(["<1 ms", "13 ms", "1.53 s"]);
  });

  it("indents JSON bodies and leaves others alone", () => {
    expect(prettyBody('{"a":1}', [["Content-Type", "application/json"]])).toBe('{\n  "a": 1\n}');
    expect(prettyBody("{not json", undefined)).toBe("{not json");
    expect(prettyBody("plain", [["content-type", "text/plain"]])).toBe("plain");
  });
});

describe("formatBodySize", () => {
  it("gives the size, and says when only the start is shown", () => {
    expect(formatBodySize({ size: 512, truncated: false, binary: false })).toBe("512 B");
    expect(formatBodySize({ size: 100_000, truncated: true, binary: false })).toBe("97.7 KB, only the start is shown");
  });

  it("says how a decompressed body was sent", () => {
    expect(
      formatBodySize({ size: 2048, truncated: false, binary: false, decodedFrom: "gzip", compressedSize: 300 }),
    ).toBe("2.0 KB, 300 B as sent with gzip");
    expect(
      formatBodySize({ size: 70_000, truncated: true, binary: false, decodedFrom: "deflate", compressedSize: 70_000 }),
    ).toBe("68.4 KB deflate-compressed, only the start is shown");
  });

  it("says how a body left compressed was sent", () => {
    expect(formatBodySize({ size: 300, truncated: false, binary: true, compressedWith: "br" })).toBe(
      "300 B br-compressed",
    );
  });

  it("counts gRPC messages", () => {
    expect(formatBodySize({ size: 14, truncated: false, binary: false, grpcMessages: 2 })).toBe(
      "14 B, 2 gRPC messages",
    );
  });
});
