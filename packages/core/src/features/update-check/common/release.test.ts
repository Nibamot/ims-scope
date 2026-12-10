/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { isNewerVersion, parseLatestRelease, toVersion } from "./release";

describe("update-check release", () => {
  describe("toVersion", () => {
    it.each([
      ["v2.6.0", "2.6.0"],
      ["2.6.0", "2.6.0"],
      ["V2.6.0", "2.6.0"],
      [" v2.6.0 ", "2.6.0"],
      ["v2.6.0-beta.1", "2.6.0-beta.1"],
    ])("reads %j as %j", (input, expected) => {
      expect(toVersion(input)).toBe(expected);
    });

    it.each(["", "latest", "v2.6", "release-2.6.0"])("refuses %j", (input) => {
      expect(toVersion(input)).toBeUndefined();
    });
  });

  describe("isNewerVersion", () => {
    it.each([
      ["v2.6.0", "2.5.0", true],
      ["2.6.0", "v2.5.0", true],
      ["v2.5.1", "2.5.0", true],
      ["v3.0.0", "2.99.99", true],
      ["v2.5.0", "2.5.0", false],
      ["v2.4.0", "2.5.0", false],
      // A final release is newer than any pre-release of the same version.
      ["v2.6.0", "2.6.0-beta.1", true],
      ["v2.6.0-beta.2", "2.6.0-beta.1", true],
      ["v2.6.0-beta.1", "2.6.0", false],
      ["v2.6.0-beta.1", "2.5.0", true],
      ["not-a-version", "2.5.0", false],
      ["v2.6.0", "not-a-version", false],
    ])("%j against %j is %j", (candidate, current, expected) => {
      expect(isNewerVersion(candidate, current)).toBe(expected);
    });
  });

  describe("parseLatestRelease", () => {
    it("builds the release page from the tag, ignoring any URL in the response", () => {
      expect(
        parseLatestRelease({
          tag_name: "v2.6.0",
          html_url: "https://example.com/somewhere-else",
          draft: false,
          prerelease: false,
        }),
      ).toEqual({
        version: "2.6.0",
        url: "https://github.com/Nibamot/ims-scope/releases/tag/v2.6.0",
      });
    });

    it.each([
      ["null", null],
      ["a string", "v2.6.0"],
      ["no tag", { draft: false }],
      ["a non-string tag", { tag_name: 260 }],
      ["a tag that is not a version", { tag_name: "nightly" }],
      ["a draft", { tag_name: "v2.6.0", draft: true }],
      ["a pre-release", { tag_name: "v2.6.0-rc.1", prerelease: true }],
    ])("refuses %s", (_, body) => {
      expect(() => parseLatestRelease(body)).toThrow();
    });
  });
});
