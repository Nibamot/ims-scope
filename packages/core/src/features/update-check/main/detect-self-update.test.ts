/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { detectSelfUpdate } from "./detect-self-update";

import type { DetectSelfUpdateDependencies } from "./detect-self-update";

const macApp = "/Applications/IMS-Scope.app/Contents/MacOS/IMS-Scope";

const detect = (overrides: Partial<DetectSelfUpdateDependencies>) =>
  detectSelfUpdate({
    platform: "darwin",
    execPath: macApp,
    env: {},
    productName: "IMS-Scope",
    isPackaged: true,
    pathExists: async () => false,
    canWrite: async () => true,
    hasAppleSignature: async () => true,
    ...overrides,
  });

describe("detectSelfUpdate", () => {
  it("never updates a development build", async () => {
    expect(await detect({ isPackaged: false })).toBe(false);
  });

  describe("on macOS", () => {
    it("updates an app the user can replace", async () => {
      const canWrite = vi.fn(async () => true);

      expect(await detect({ canWrite })).toBe(true);
      expect(canWrite).toHaveBeenCalledWith("/Applications/IMS-Scope.app");
      expect(canWrite).toHaveBeenCalledWith("/Applications");
    });

    it("leaves an app without a Developer ID signature, whose update Squirrel would refuse", async () => {
      const hasAppleSignature = vi.fn(async () => false);

      expect(await detect({ hasAppleSignature })).toBe(false);
      expect(hasAppleSignature).toHaveBeenCalledWith("/Applications/IMS-Scope.app");
    });

    it("leaves an app installed by the PKG, which root owns", async () => {
      expect(await detect({ canWrite: async (path) => path === "/Applications" })).toBe(false);
    });

    it("leaves an app in a folder the user cannot write to", async () => {
      expect(await detect({ canWrite: async (path) => path !== "/Applications" })).toBe(false);
    });

    it("leaves an app run straight from the DMG", async () => {
      expect(await detect({ execPath: "/Volumes/IMS-Scope 2.7.0/IMS-Scope.app/Contents/MacOS/IMS-Scope" })).toBe(false);
    });

    it("leaves a quarantined copy macOS runs from elsewhere", async () => {
      expect(
        await detect({
          execPath: "/private/var/folders/x1/T/AppTranslocation/0A1B/d/IMS-Scope.app/Contents/MacOS/IMS-Scope",
        }),
      ).toBe(false);
    });

    it("leaves an executable outside the app bundle", async () => {
      expect(await detect({ execPath: "/usr/local/bin/ims-scope" })).toBe(false);
    });
  });

  describe("on Linux", () => {
    it("updates an AppImage in a folder the user can write to", async () => {
      const canWrite = vi.fn(async () => true);

      expect(
        await detect({
          platform: "linux",
          execPath: "/tmp/.mount_IMS-ScXyZ/ims-scope",
          env: { APPIMAGE: "/home/me/Apps/IMS-Scope-2.7.0-linux-amd64.AppImage" },
          canWrite,
        }),
      ).toBe(true);
      expect(canWrite).toHaveBeenCalledWith("/home/me/Apps");
    });

    it("leaves an AppImage in a folder the user cannot write to", async () => {
      expect(
        await detect({
          platform: "linux",
          env: { APPIMAGE: "/opt/apps/IMS-Scope.AppImage" },
          canWrite: async () => false,
        }),
      ).toBe(false);
    });

    it("leaves a DEB or RPM install", async () => {
      expect(await detect({ platform: "linux", execPath: "/opt/IMS-Scope/ims-scope" })).toBe(false);
    });
  });

  describe("on Windows", () => {
    const execPath = "C:\\Users\\me\\AppData\\Local\\Programs\\IMS-Scope\\IMS-Scope.exe";

    it("updates an install from the NSIS installer", async () => {
      const pathExists = vi.fn(async () => true);

      expect(await detect({ platform: "win32", execPath, pathExists })).toBe(true);
      expect(pathExists).toHaveBeenCalledWith(
        "C:\\Users\\me\\AppData\\Local\\Programs\\IMS-Scope\\Uninstall IMS-Scope.exe",
      );
    });

    it("leaves an install from the MSI, which has no NSIS uninstaller", async () => {
      expect(await detect({ platform: "win32", execPath, pathExists: async () => false })).toBe(false);
    });

    it("leaves the portable executable", async () => {
      expect(
        await detect({
          platform: "win32",
          execPath,
          env: { PORTABLE_EXECUTABLE_DIR: "C:\\Users\\me\\Downloads" },
          pathExists: async () => true,
        }),
      ).toBe(false);
    });
  });
});
