/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { latestReleaseUrl } from "../common/release";
import { createRequestLatestRelease, proxyUriFromPacResult, updateCheckUserAgent } from "./request-latest-release";

import type { UpdateCheckFetch, UpdateCheckResponse } from "./request-latest-release";

const respond =
  (response: Partial<UpdateCheckResponse>): UpdateCheckFetch =>
  async () => ({ status: 200, json: async () => ({}), ...response });

describe("createRequestLatestRelease", () => {
  it("asks GitHub for the latest release with only a generic User-Agent", async () => {
    const fetch = vi.fn<UpdateCheckFetch>(respond({ json: async () => ({ tag_name: "v2.6.0" }) }));

    await expect(createRequestLatestRelease(fetch)()).resolves.toEqual({
      version: "2.6.0",
      url: "https://github.com/Nibamot/ims-scope/releases/tag/v2.6.0",
    });

    expect(fetch).toHaveBeenCalledWith(latestReleaseUrl, expect.anything());

    const { headers } = fetch.mock.calls[0][1];

    expect(headers["User-Agent"]).toBe(updateCheckUserAgent);
    expect(Object.keys(headers).sort()).toEqual(["Accept", "User-Agent", "X-GitHub-Api-Version"]);
  });

  it("fails when offline", async () => {
    const fetch: UpdateCheckFetch = async () => {
      throw new TypeError("fetch failed");
    };

    await expect(createRequestLatestRelease(fetch)()).rejects.toThrow("Could not reach GitHub: fetch failed");
  });

  it("fails when the request times out", async () => {
    const fetch: UpdateCheckFetch = (_, { signal }) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason));
      });

    await expect(createRequestLatestRelease(fetch, 5)()).rejects.toThrow("The request timed out");
  });

  it.each([403, 429])("fails when GitHub rate-limits the request with HTTP %i", async (status) => {
    await expect(createRequestLatestRelease(respond({ status }))()).rejects.toThrow(
      `GitHub refused the request (HTTP ${status}), probably because of its rate limit`,
    );
  });

  it("fails on another HTTP error", async () => {
    await expect(
      createRequestLatestRelease(respond({ status: 500, statusText: "Internal Server Error" }))(),
    ).rejects.toThrow("GitHub answered HTTP 500 Internal Server Error");
  });

  it("fails when the body is not JSON", async () => {
    const fetch = respond({
      json: async () => {
        throw new SyntaxError("Unexpected token <");
      },
    });

    await expect(createRequestLatestRelease(fetch)()).rejects.toThrow(
      "Could not read GitHub's answer: Unexpected token <",
    );
  });

  it("fails when the body is not a release", async () => {
    await expect(createRequestLatestRelease(respond({ json: async () => ({ message: "x" }) }))()).rejects.toThrow(
      "The release response has no tag",
    );
  });
});

describe("proxyUriFromPacResult", () => {
  it.each([
    ["DIRECT", undefined],
    ["", undefined],
    [undefined, undefined],
    ["SOCKS5 socks.example:1080", undefined],
    ["PROXY proxy.example:8080", "http://proxy.example:8080"],
    ["PROXY proxy.example:8080; DIRECT", "http://proxy.example:8080"],
    ["HTTPS proxy.example:443", "https://proxy.example:443"],
    ["DIRECT; PROXY proxy.example:8080", undefined],
  ])("reads %j as %j", (pacResult, expected) => {
    expect(proxyUriFromPacResult(pacResult)).toBe(expected);
  });
});
