/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import * as semver from "semver";

export const releasesRepository = "Nibamot/ims-scope";
export const latestReleaseUrl = `https://api.github.com/repos/${releasesRepository}/releases/latest`;

/**
 * The fields of GitHub's "get the latest release" response that the check reads.
 */
export interface GitHubReleaseResponse {
  tag_name?: unknown;
  draft?: unknown;
  prerelease?: unknown;
}

export interface LatestRelease {
  /** The release version without its `v` prefix, e.g. `2.6.0`. */
  version: string;
  /** The release page. It is built from the version, never taken from the response. */
  url: string;
}

/**
 * Turns a release tag or a version (`v2.6.0`, `2.6.0`, `v2.6.0-beta.1`) into a
 * clean semantic version, or `undefined` when it is not one.
 */
export const toVersion = (tagOrVersion: string): string | undefined =>
  semver.valid(tagOrVersion.trim().replace(/^v/i, "")) ?? undefined;

export const releasePageUrl = (version: string) => `https://github.com/${releasesRepository}/releases/tag/v${version}`;

/**
 * Reads the latest release out of GitHub's response, refusing anything that is
 * not a published, final release with a semantic version tag.
 */
export const parseLatestRelease = (body: unknown): LatestRelease => {
  if (typeof body !== "object" || body === null) {
    throw new Error("The release response is not an object");
  }

  const { tag_name: tag, draft, prerelease } = body as GitHubReleaseResponse;

  if (typeof tag !== "string") {
    throw new Error("The release response has no tag");
  }

  if (draft === true || prerelease === true) {
    throw new Error(`The latest release ${tag} is a draft or a pre-release`);
  }

  const version = toVersion(tag);

  if (!version) {
    throw new Error(`The release tag ${tag} is not a version`);
  }

  return { version, url: releasePageUrl(version) };
};

/**
 * Whether `candidate` is a later version than `current`. Either may carry a `v`
 * prefix. A version that cannot be read is never newer.
 */
export const isNewerVersion = (candidate: string, current: string): boolean => {
  const candidateVersion = toVersion(candidate);
  const currentVersion = toVersion(current);

  if (!candidateVersion || !currentVersion) {
    return false;
  }

  return semver.gt(candidateVersion, currentVersion);
};
