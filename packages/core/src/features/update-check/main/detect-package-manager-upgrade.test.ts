/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { aptUpgrade, homebrewUpgrade } from "../common/package-manager-upgrade";
import { detectPackageManagerUpgrade } from "./detect-package-manager-upgrade";

const detect = (platform: string, execPath: string, existingPaths: string[]) =>
  detectPackageManagerUpgrade({
    platform,
    execPath,
    productName: "IMS-Scope",
    pathExists: async (path) => existingPaths.includes(path),
  });

const macApp = "/Applications/IMS-Scope.app/Contents/MacOS/IMS-Scope";
const debApp = "/opt/IMS-Scope/ims-scope";
const debFiles = ["/var/lib/dpkg/info/ims-scope.list", "/etc/apt/sources.list.d/ims-scope.sources"];

describe("detectPackageManagerUpgrade", () => {
  it.each(["/opt/homebrew/Caskroom/ims-scope", "/usr/local/Caskroom/ims-scope"])(
    "finds the Homebrew cask in %s",
    async (caskroom) => {
      expect(await detect("darwin", macApp, [caskroom])).toEqual(homebrewUpgrade);
    },
  );

  it("does not take a DMG install for Homebrew", async () => {
    expect(await detect("darwin", macApp, [])).toBeUndefined();
  });

  it("does not take a development build for Homebrew", async () => {
    expect(
      await detect("darwin", "/repo/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron", [
        "/opt/homebrew/Caskroom/ims-scope",
      ]),
    ).toBeUndefined();
  });

  it("finds a .deb install with its APT repository", async () => {
    expect(await detect("linux", debApp, debFiles)).toEqual(aptUpgrade);
  });

  it("does not offer APT once the repository was removed", async () => {
    expect(await detect("linux", debApp, [debFiles[0]])).toBeUndefined();
  });

  it("does not offer APT for an RPM install", async () => {
    expect(await detect("linux", debApp, [])).toBeUndefined();
  });

  it("does not offer APT to an AppImage next to a .deb install", async () => {
    expect(await detect("linux", "/tmp/.mount_IMS-ScAbCdEf/ims-scope", debFiles)).toBeUndefined();
  });

  it("offers no package manager on Windows", async () => {
    expect(await detect("win32", "C:\\Program Files\\IMS-Scope\\IMS-Scope.exe", [])).toBeUndefined();
  });
});
