/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { parseTempShellQuery, toTempShellQuery } from "./temp-shell";

import type { TempShellSpec } from "./temp-shell";

const spec: TempShellSpec = {
  namespace: "team-a",
  image: "registry.example.com/team/debug:1.0",
  imagePullSecret: "regcred",
  ttlMinutes: 30,
};

const toParams = (query: Record<string, string | undefined>) =>
  new URLSearchParams(Object.entries(query).filter((entry): entry is [string, string] => entry[1] !== undefined));

describe("temp shell query", () => {
  it("survives the trip from the tab to the main process", () => {
    expect(parseTempShellQuery(toParams(toTempShellQuery(spec)))).toEqual(spec);
  });

  it("leaves the pull secret out when there is none", () => {
    const withoutSecret = { ...spec, imagePullSecret: undefined };

    expect(toTempShellQuery(withoutSecret)).not.toHaveProperty("tempShellPullSecret");
    expect(parseTempShellQuery(toParams(toTempShellQuery(withoutSecret)))).toEqual(withoutSecret);
  });

  it("is not a temp shell request without a namespace", () => {
    expect(parseTempShellQuery(new URLSearchParams({ node: "worker-1" }))).toBeUndefined();
  });

  it.each([
    ["a namespace that is not a DNS label", { namespace: "Team_A" }],
    ["an image with whitespace", { image: "debug:1.0 --privileged" }],
    ["an empty image", { image: "" }],
    ["a pull secret that is not a DNS subdomain", { imagePullSecret: "reg cred" }],
    ["a time limit of zero", { ttlMinutes: 0 }],
    ["a time limit over a day", { ttlMinutes: 24 * 60 + 1 }],
  ])("rejects %s", (_, override) => {
    const query = toTempShellQuery({ ...spec, ...override } as TempShellSpec);

    expect(() => parseTempShellQuery(toParams(query))).toThrow();
  });

  it("rejects a time limit that is not a whole number", () => {
    const query = { ...toTempShellQuery(spec), tempShellTtl: "1.5" };

    expect(() => parseTempShellQuery(toParams(query))).toThrow();
  });
});
