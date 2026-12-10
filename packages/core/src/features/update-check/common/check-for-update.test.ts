/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { checkForUpdate } from "./check-for-update";
import { releasePageUrl } from "./release";

const release = (version: string) => ({ version, url: releasePageUrl(version) });

describe("checkForUpdate", () => {
  it("offers a newer release", async () => {
    const result = await checkForUpdate({
      currentVersion: "2.5.0",
      requestLatestRelease: async () => release("2.6.0"),
      skippedVersion: undefined,
    });

    expect(result).toEqual({ status: "update-available", currentVersion: "2.5.0", release: release("2.6.0") });
  });

  it.each(["2.6.0", "2.7.0"])("is up to date when running %s and the latest is 2.6.0", async (currentVersion) => {
    const result = await checkForUpdate({
      currentVersion,
      requestLatestRelease: async () => release("2.6.0"),
      skippedVersion: undefined,
    });

    expect(result.status).toBe("up-to-date");
  });

  describe("given the user skipped 2.6.0", () => {
    it("does not offer 2.6.0 again", async () => {
      const result = await checkForUpdate({
        currentVersion: "2.5.0",
        requestLatestRelease: async () => release("2.6.0"),
        skippedVersion: "2.6.0",
      });

      expect(result.status).toBe("skipped");
    });

    it("still matches a skipped version stored with a v prefix", async () => {
      const result = await checkForUpdate({
        currentVersion: "2.5.0",
        requestLatestRelease: async () => release("2.6.0"),
        skippedVersion: "v2.6.0",
      });

      expect(result.status).toBe("skipped");
    });

    it("offers 2.6.1", async () => {
      const result = await checkForUpdate({
        currentVersion: "2.5.0",
        requestLatestRelease: async () => release("2.6.1"),
        skippedVersion: "2.6.0",
      });

      expect(result.status).toBe("update-available");
    });
  });

  it("turns a failed request into a failed result instead of throwing", async () => {
    const result = await checkForUpdate({
      currentVersion: "2.5.0",
      requestLatestRelease: async () => {
        throw new Error("offline");
      },
      skippedVersion: undefined,
    });

    expect(result).toEqual({ status: "failed", currentVersion: "2.5.0", error: "offline" });
  });
});
