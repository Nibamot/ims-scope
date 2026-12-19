/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { isPodSniffExpired, parsePodSniffQuery, podSniffPods, podSniffTargetName, toPodSniffQuery } from "./pod-sniff";

import type { PodSniffSpec } from "./pod-sniff";

const spec: PodSniffSpec = {
  namespace: "team-a",
  pod: "api-7d9f8-abcde",
  image: "docker.io/nicolaka/netshoot:latest",
  interface: "any",
  filter: 'port 443 and host 10.0.0.5 or "quoted" $(not-a-command)',
  durationMinutes: 10,
  packetLimit: 5000,
  wiresharkPath: "/Applications/Wireshark.app/Contents/MacOS/Wireshark",
  expiresAt: 1_900_000_000_000,
};

const toParams = (query: Record<string, string | undefined>) =>
  new URLSearchParams(Object.entries(query).filter((entry): entry is [string, string] => entry[1] !== undefined));

describe("pod capture query", () => {
  it("survives the trip from the tab to the main process", () => {
    expect(parsePodSniffQuery(toParams(toPodSniffQuery(spec)))).toEqual(spec);
  });

  it("leaves out the optional fields when they are not set", () => {
    const minimal = { ...spec, filter: undefined, packetLimit: undefined, wiresharkPath: undefined };
    const query = toPodSniffQuery(minimal);

    expect(Object.keys(query)).not.toEqual(expect.arrayContaining(["sniffFilter"]));
    expect(query).not.toHaveProperty("sniffPacketLimit");
    expect(query).not.toHaveProperty("sniffWireshark");
    expect(parsePodSniffQuery(toParams(query))).toEqual(minimal);
  });

  it("carries the choice of viewer, and reads none as Wireshark's, as older tabs had", () => {
    const inApp = { ...spec, viewer: "app" as const };

    expect(parsePodSniffQuery(toParams(toPodSniffQuery(inApp)))).toEqual(inApp);
    expect(toPodSniffQuery(spec)).not.toHaveProperty("sniffViewer");
    expect(parsePodSniffQuery(toParams(toPodSniffQuery(spec)))?.viewer).toBeUndefined();
  });

  it("refuses an unknown viewer", () => {
    expect(() => parsePodSniffQuery(toParams({ ...toPodSniffQuery(spec), sniffViewer: "/bin/sh" }))).toThrow(
      /Invalid viewer/,
    );
  });

  describe("of a workload", () => {
    const workload: PodSniffSpec = {
      ...spec,
      viewer: "app",
      pod: "api-7d9f8-abcde",
      pods: ["api-7d9f8-abcde", "api-7d9f8-fghij", "api-7d9f8-klmno"],
      workload: "Deployment/api",
    };
    const parse = (override: Record<string, string | undefined>) =>
      parsePodSniffQuery(toParams({ ...toPodSniffQuery(workload), ...override }));

    it("carries its pods and its name", () => {
      expect(parsePodSniffQuery(toParams(toPodSniffQuery(workload)))).toEqual(workload);
      expect(podSniffPods(workload)).toEqual(workload.pods);
      expect(podSniffTargetName(workload)).toBe("Deployment api");
    });

    it("is one pod, named by it, without them", () => {
      expect(podSniffPods(spec)).toEqual([spec.pod]);
      expect(podSniffTargetName(spec)).toBe(spec.pod);
      expect(toPodSniffQuery(spec)).not.toHaveProperty("sniffPods");
    });

    it.each([
      ["in Wireshark", { sniffViewer: undefined }, /only be shown in the app/],
      [
        "of more than ten pods",
        { sniffPods: Array.from({ length: 11 }, (_, i) => `api-${i}`).join(",") },
        /at most 10/,
      ],
      ["with an invalid pod name", { sniffPods: "api-7d9f8-abcde,Bad Pod" }, /Invalid pod name/],
      ["with a pod twice", { sniffPods: "api-7d9f8-abcde,api-7d9f8-abcde" }, /must be different/],
      ["without its first pod", { sniffPods: "api-7d9f8-fghij" }, /include its first pod/],
      ["with a workload that is not Kind/name", { sniffWorkload: "Deployment api" }, /Invalid workload/],
    ])("is refused %s", (_, override, error) => {
      expect(() => parse(override)).toThrow(error);
    });
  });

  it("is not a capture request without a pod", () => {
    expect(parsePodSniffQuery(new URLSearchParams({ node: "worker-1" }))).toBeUndefined();
  });

  it.each([
    ["a namespace that is not a DNS label", { namespace: "Team_A" }],
    ["a pod name that is not a DNS subdomain", { pod: "api pod" }],
    ["an image with whitespace", { image: "netshoot --privileged" }],
    ["an interface with a slash", { interface: "../eth0" }],
    ["an interface name that is too long", { interface: "averyveryverylongname" }],
    ["a filter with a newline", { filter: "port 443\nhost 1.2.3.4" }],
    ["a filter that is too long", { filter: "a".repeat(2049) }],
    ["a time limit of zero", { durationMinutes: 0 }],
    ["a time limit over a day", { durationMinutes: 24 * 60 + 1 }],
    ["a packet limit of zero", { packetLimit: 0 }],
    ["a Wireshark path with a control character", { wiresharkPath: "/bin/wire\u0007shark" }],
  ])("rejects %s", (_, override) => {
    const query = toPodSniffQuery({ ...spec, ...override } as PodSniffSpec);

    expect(() => parsePodSniffQuery(toParams(query))).toThrow();
  });

  it("knows when a capture's time is up", () => {
    expect(isPodSniffExpired(spec, spec.expiresAt - 1)).toBe(false);
    expect(isPodSniffExpired(spec, spec.expiresAt)).toBe(true);
  });
});
