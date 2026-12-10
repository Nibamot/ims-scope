/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { latestReleaseUrl, parseLatestRelease } from "../common/release";

import type { LatestRelease } from "../common/release";

export const updateCheckTimeoutMs = 10_000;

/** Generic on purpose: the request identifies the client, never the user or their clusters. */
export const updateCheckUserAgent = "ims-scope-update-check";

export interface UpdateCheckResponse {
  status: number;
  statusText?: string;
  json(): Promise<unknown>;
}

export type UpdateCheckFetch = (
  url: string,
  init: { headers: Record<string, string>; signal: AbortSignal },
) => Promise<UpdateCheckResponse>;

const describeHttpFailure = (response: UpdateCheckResponse) => {
  if (response.status === 403 || response.status === 429) {
    return `GitHub refused the request (HTTP ${response.status}), probably because of its rate limit`;
  }

  return `GitHub answered HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ""}`;
};

const describeError = (error: unknown) => {
  if (error instanceof Error) {
    return error.name === "AbortError" || error.name === "TimeoutError" ? "The request timed out" : error.message;
  }

  return typeof error === "string" && error.startsWith("Operation timed out") ? "The request timed out" : String(error);
};

/**
 * Builds the request for GitHub's latest release. It throws an `Error` with a
 * message fit for the user on every failure: no network, a timeout, a refusal
 * (403/429 rate limits), any other HTTP error, or a body it cannot read.
 */
export const createRequestLatestRelease =
  (fetch: UpdateCheckFetch, timeoutMs = updateCheckTimeoutMs) =>
  async (): Promise<LatestRelease> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort("Operation timed out"), timeoutMs);

    try {
      let response: UpdateCheckResponse;
      let body: unknown;

      try {
        response = await fetch(latestReleaseUrl, {
          headers: {
            Accept: "application/vnd.github+json",
            "User-Agent": updateCheckUserAgent,
            "X-GitHub-Api-Version": "2022-11-28",
          },
          signal: controller.signal,
        });
      } catch (error) {
        throw new Error(`Could not reach GitHub: ${describeError(error)}`);
      }

      if (response.status < 200 || response.status >= 300) {
        throw new Error(describeHttpFailure(response));
      }

      try {
        body = await response.json();
      } catch (error) {
        throw new Error(`Could not read GitHub's answer: ${describeError(error)}`);
      }

      return parseLatestRelease(body);
    } finally {
      clearTimeout(timer);
    }
  };

/**
 * Picks the proxy out of a PAC-style answer from Electron's `resolveProxy`, e.g.
 * `PROXY proxy.example:8080; DIRECT`. Only HTTP(S) proxies can carry the request;
 * for `DIRECT`, SOCKS or nothing it returns `undefined`, meaning a direct connection.
 */
export const proxyUriFromPacResult = (pacResult: string | undefined): string | undefined => {
  const first = pacResult?.split(";")[0]?.trim();
  const match = first?.match(/^(PROXY|HTTPS)\s+(\S+)$/i);

  if (!match) {
    return undefined;
  }

  const [, kind, hostAndPort] = match;

  return `${kind.toUpperCase() === "HTTPS" ? "https" : "http"}://${hostAndPort}`;
};
