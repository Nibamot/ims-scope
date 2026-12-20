/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import {
  buildServiceMap,
  matchesServiceMapSelection,
  maxExternalNodes,
  otherAddressesId,
  serviceMapColumns,
} from "./service-map";

import type { TrafficEntry } from "../../../../common/terminal/pod-traffic";
import type { EndpointName } from "./endpoint-names.injectable";

const names = new Map<string, EndpointName>([
  ["10.0.0.1", { kind: "Pod", name: "client-a", namespace: "shop", workload: { kind: "Deployment", name: "client" } }],
  ["10.0.0.2", { kind: "Pod", name: "client-b", namespace: "shop", workload: { kind: "Deployment", name: "client" } }],
  ["10.0.0.3", { kind: "Pod", name: "web-0", namespace: "shop", workload: { kind: "StatefulSet", name: "web" } }],
  ["10.0.0.9", { kind: "Pod", name: "lonely", namespace: "shop" }],
  ["10.96.0.5", { kind: "Service", name: "web", namespace: "shop" }],
  ["10.96.0.10", { kind: "Service", name: "kube-dns", namespace: "kube-system" }],
]);

let nextId = 1;
const entry = (client: string, server: string, override: Partial<TrafficEntry> = {}): TrafficEntry => ({
  id: nextId++,
  protocol: "HTTP/1",
  time: 0,
  client: { ip: client, port: 40000 },
  server: { ip: server, port: 80 },
  method: "GET",
  path: "/",
  status: 200,
  durationMs: 10,
  ...override,
});

const client = "Deployment/shop/client";
const web = "Service/shop/web";
const webSet = "StatefulSet/shop/web";
const dns = "Service/kube-system/kube-dns";

describe("buildServiceMap", () => {
  it("puts a workload's pods in one box, and sums the requests of each caller and callee", () => {
    const map = buildServiceMap(
      [
        entry("10.0.0.1", "10.96.0.5", { capturedIn: ["client-a"] }),
        entry("10.0.0.2", "10.96.0.5", { status: 503, durationMs: 30 }),
        entry("10.0.0.2", "10.96.0.5", { status: undefined, durationMs: undefined }),
        entry("10.0.0.1", "10.96.0.10", { protocol: "DNS", method: undefined, rcode: "NOERROR", status: undefined }),
      ],
      names,
    );

    expect(map.nodes.find((node) => node.id === client)).toMatchObject({
      kind: "Deployment",
      apiVersion: "apps/v1",
      name: "client",
      captured: true,
      pods: [
        { name: "client-a", namespace: "shop" },
        { name: "client-b", namespace: "shop" },
      ],
    });
    expect(map.nodes.find((node) => node.id === web)).toMatchObject({
      received: 3,
      failed: 1,
      health: "warning",
      state: "3 in, 1 failed",
      captured: false,
    });
    expect(map.edges).toEqual([
      {
        from: client,
        to: web,
        requests: 3,
        connections: 0,
        errors: 1,
        pending: 1,
        medianMs: 20,
        protocols: ["HTTP/1"],
      },
      { from: client, to: dns, requests: 1, connections: 0, errors: 0, pending: 0, medianMs: 10, protocols: ["DNS"] },
    ]);
  });

  it("counts connections apart from requests, and leaves their lifetimes out of the median time", () => {
    const connection = { protocol: "TCP", method: undefined, status: undefined, bytesSent: 10 } as const;
    const map = buildServiceMap(
      [
        entry("10.0.0.1", "10.96.0.5", { durationMs: 4 }),
        entry("10.0.0.1", "10.96.0.5", { ...connection, connectionState: "closed", durationMs: 60_000 }),
        entry("10.0.0.1", "10.96.0.5", { ...connection, connectionState: "refused", durationMs: 1 }),
      ],
      names,
    );

    expect(map.edges).toEqual([
      expect.objectContaining({ requests: 1, connections: 2, errors: 1, medianMs: 4, protocols: ["HTTP/1", "TCP"] }),
    ]);
  });

  it("names a pod without a workload, and an address outside the cluster by the host asked for", () => {
    const map = buildServiceMap(
      [
        entry("10.0.0.9", "93.184.215.14", { protocol: "TLS", method: undefined, serverName: "example.com" }),
        entry("10.0.0.9", "127.0.0.1"),
      ],
      names,
    );

    expect(map.nodes.map((node) => [node.id, node.kind, node.name])).toEqual([
      ["Pod/shop/lonely", "Pod", "lonely"],
      ["ip:93.184.215.14", "Address", "example.com (93.184.215.14)"],
      ["external:localhost", "Address", "localhost"],
    ]);
  });

  it("keeps the busiest addresses outside the cluster apart, and the rest together", () => {
    const entries = Array.from({ length: maxExternalNodes + 3 }, (_, index) =>
      // The first address gets the most requests.
      Array.from({ length: index === 0 ? 5 : 1 }, () => entry("10.0.0.9", `203.0.113.${index + 1}`)),
    ).flat();
    const map = buildServiceMap(entries, names);
    const addresses = map.nodes.filter((node) => node.kind === "Address");

    expect(addresses).toHaveLength(maxExternalNodes);
    expect(addresses[0].id).toBe("ip:203.0.113.1");
    expect(map.nodes.find((node) => node.id === otherAddressesId)).toMatchObject({
      name: "Other addresses",
      received: 3,
    });
  });

  it("counts a box calling itself without an arrow", () => {
    const map = buildServiceMap([entry("10.0.0.1", "10.0.0.2")], names);

    expect(map.edges).toEqual([]);
    expect(map.nodes).toEqual([expect.objectContaining({ id: client, toItself: 1, received: 1 })]);
  });
});

describe("serviceMapColumns", () => {
  it("places callers left of what they call", () => {
    const map = buildServiceMap(
      [entry("10.0.0.1", "10.96.0.5"), entry("10.0.0.3", "10.96.0.10"), entry("10.96.0.5", "10.0.0.3")],
      names,
    );

    expect(Object.fromEntries(serviceMapColumns(map))).toEqual({ [client]: 0, [web]: 1, [webSet]: 2, [dns]: 3 });
  });

  it("starts a cycle from the captured box", () => {
    const map = buildServiceMap(
      [entry("10.0.0.1", "10.0.0.3"), entry("10.0.0.3", "10.0.0.1", { capturedIn: ["web-0"] })],
      names,
    );

    expect(Object.fromEntries(serviceMapColumns(map))).toEqual({ [webSet]: 0, [client]: 1 });
  });
});

describe("matchesServiceMapSelection", () => {
  const entries = [entry("10.0.0.1", "10.96.0.5"), entry("10.0.0.1", "10.96.0.10"), entry("10.0.0.3", "10.96.0.10")];
  const { nodeIdOf } = buildServiceMap(entries, names);

  it("narrows to an arrow's requests, or to those to and from a box", () => {
    const onArrow = entries.filter((e) =>
      matchesServiceMapSelection(e, { from: client, to: dns, label: "" }, nodeIdOf),
    );
    const atBox = entries.filter((e) => matchesServiceMapSelection(e, { node: dns, label: "" }, nodeIdOf));

    expect(onArrow).toEqual([entries[1]]);
    expect(atBox).toEqual([entries[1], entries[2]]);
  });
});
