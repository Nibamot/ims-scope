/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { aptUpgrade, homebrewUpgrade } from "../common/package-manager-upgrade";
import { detectPackageManagerUpgrade } from "./detect-package-manager-upgrade";

interface FakeFileSystem {
  /** Paths that exist, besides those of `links`. */
  paths?: string[];
  /** Symbolic links, by path, with the path they point to. */
  links?: Record<string, string>;
}

const detect = (platform: string, execPath: string, { paths = [], links = {} }: FakeFileSystem = {}) => {
  const all = [...paths, ...Object.keys(links)];

  return detectPackageManagerUpgrade({
    platform,
    execPath,
    productName: "IMS-Scope",
    pathExists: async (path) => all.some((existing) => existing === path || existing.startsWith(`${path}/`)),
    readDirectory: async (directory) => [
      ...new Set(
        all
          .filter((path) => path.startsWith(`${directory}/`))
          .map((path) => path.slice(directory.length + 1).split("/")[0]),
      ),
    ],
    realPath: async (path) => {
      const target = links[path] ?? path;

      return all.includes(path) || all.includes(target) ? target : undefined;
    },
  });
};

const macApp = "/Applications/IMS-Scope.app/Contents/MacOS/IMS-Scope";
const appleSiliconCaskroom = "/opt/homebrew/Caskroom/ims-scope";
const caskOf = (caskroom: string, version: string, target: string): FakeFileSystem => ({
  paths: [`${caskroom}/.metadata/INSTALL_RECEIPT.json`, target],
  links: { [`${caskroom}/${version}/IMS-Scope.app`]: target },
});
const debApp = "/opt/IMS-Scope/ims-scope";
const debFiles = ["/var/lib/dpkg/info/ims-scope.list", "/etc/apt/sources.list.d/ims-scope.sources"];

describe("detectPackageManagerUpgrade", () => {
  it.each([appleSiliconCaskroom, "/usr/local/Caskroom/ims-scope"])(
    "finds the app that the Homebrew cask in %s installed",
    async (caskroom) => {
      expect(await detect("darwin", macApp, caskOf(caskroom, "2.8.3", "/Applications/IMS-Scope.app"))).toEqual(
        homebrewUpgrade,
      );
    },
  );

  it("finds the app that Homebrew installed in another --appdir", async () => {
    const app = "/Users/someone/Applications/IMS-Scope.app";

    expect(
      await detect("darwin", `${app}/Contents/MacOS/IMS-Scope`, caskOf(appleSiliconCaskroom, "2.8.3", app)),
    ).toEqual(homebrewUpgrade);
  });

  it("does not take a DMG install for Homebrew", async () => {
    expect(await detect("darwin", macApp, { paths: ["/Applications/IMS-Scope.app"] })).toBeUndefined();
  });

  it("does not take a DMG copy next to the app that Homebrew installed for Homebrew", async () => {
    const copy = "/Users/someone/Applications/IMS-Scope.app";

    expect(
      await detect("darwin", `${copy}/Contents/MacOS/IMS-Scope`, {
        ...caskOf(appleSiliconCaskroom, "2.8.3", "/Applications/IMS-Scope.app"),
        paths: [`${appleSiliconCaskroom}/.metadata/INSTALL_RECEIPT.json`, "/Applications/IMS-Scope.app", copy],
      }),
    ).toBeUndefined();
  });

  it("does not take a development build for Homebrew", async () => {
    expect(
      await detect(
        "darwin",
        "/repo/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron",
        caskOf(appleSiliconCaskroom, "2.8.3", "/Applications/IMS-Scope.app"),
      ),
    ).toBeUndefined();
  });

  it("finds a .deb install with its APT repository", async () => {
    expect(await detect("linux", debApp, { paths: debFiles })).toEqual(aptUpgrade);
  });

  it("does not offer APT once the repository was removed", async () => {
    expect(await detect("linux", debApp, { paths: [debFiles[0]] })).toBeUndefined();
  });

  it("does not offer APT for an RPM install", async () => {
    expect(await detect("linux", debApp)).toBeUndefined();
  });

  it("does not offer APT to an AppImage next to a .deb install", async () => {
    expect(await detect("linux", "/tmp/.mount_IMS-ScAbCdEf/ims-scope", { paths: debFiles })).toBeUndefined();
  });

  it("offers no package manager on Windows", async () => {
    expect(await detect("win32", "C:\\Program Files\\IMS-Scope\\IMS-Scope.exe")).toBeUndefined();
  });
});
