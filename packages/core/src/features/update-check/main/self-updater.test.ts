/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { releasePageUrl } from "../common/release";
import { createSelfUpdater } from "./self-updater";

import type { UpdateAvailable } from "../common/channels";

const update: UpdateAvailable = {
  version: "2.8.0",
  currentVersion: "2.7.0",
  url: releasePageUrl("2.8.0"),
  canInstall: true,
};

const setUp = (download: () => Promise<string>) => {
  const dependencies = {
    download: vi.fn(download),
    notifyDownloaded: vi.fn(),
    notifyFailed: vi.fn(),
    notifyUpdateAvailable: vi.fn(),
    warn: vi.fn(),
  };

  return { ...dependencies, selfUpdater: createSelfUpdater(dependencies) };
};

describe("createSelfUpdater", () => {
  it("says when the update is downloaded and ready to install", async () => {
    const { selfUpdater, notifyDownloaded } = setUp(async () => "2.8.0");

    await selfUpdater.install(update, { userInitiated: false });

    expect(notifyDownloaded).toHaveBeenCalledWith({
      version: "2.8.0",
      currentVersion: "2.7.0",
      url: "https://github.com/Nibamot/ims-scope/releases/tag/v2.8.0",
    });
  });

  it("announces the version it downloaded, when the release moved on since the check", async () => {
    const { selfUpdater, notifyDownloaded } = setUp(async () => "2.8.1");

    await selfUpdater.install(update, { userInitiated: false });

    expect(notifyDownloaded).toHaveBeenCalledWith(
      expect.objectContaining({ version: "2.8.1", url: releasePageUrl("2.8.1") }),
    );
  });

  it("downloads once while a download is under way", async () => {
    let finish: (version: string) => void = () => {};
    const { selfUpdater, download } = setUp(() => new Promise((resolve) => (finish = resolve)));

    const first = selfUpdater.install(update, { userInitiated: false });
    const second = selfUpdater.install(update, { userInitiated: true });

    finish("2.8.0");
    await Promise.all([first, second]);

    expect(download).toHaveBeenCalledOnce();
  });

  it("does not announce a downloaded update again at the next daily check", async () => {
    const { selfUpdater, download, notifyDownloaded } = setUp(async () => "2.8.0");

    await selfUpdater.install(update, { userInitiated: false });
    await selfUpdater.install(update, { userInitiated: false });

    expect(download).toHaveBeenCalledOnce();
    expect(notifyDownloaded).toHaveBeenCalledOnce();
  });

  it("announces a downloaded update again when the user asks for it", async () => {
    const { selfUpdater, notifyDownloaded } = setUp(async () => "2.8.0");

    await selfUpdater.install(update, { userInitiated: false });
    await selfUpdater.install(update, { userInitiated: true });

    expect(notifyDownloaded).toHaveBeenCalledTimes(2);
  });

  it("tells the user why an update they asked for could not be downloaded", async () => {
    const { selfUpdater, notifyFailed, notifyUpdateAvailable, warn } = setUp(async () => {
      throw new Error("sha512 checksum mismatch");
    });

    await selfUpdater.install(update, { userInitiated: true });

    expect(notifyFailed).toHaveBeenCalledWith({
      version: "2.8.0",
      url: releasePageUrl("2.8.0"),
      error: "sha512 checksum mismatch",
    });
    expect(notifyUpdateAvailable).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith("[UPDATE-CHECK]: could not download 2.8.0: sha512 checksum mismatch");
  });

  it("offers the release page when an automatic download fails", async () => {
    const { selfUpdater, notifyFailed, notifyUpdateAvailable } = setUp(async () => {
      throw new Error("the latest release has no update for this version, platform and architecture");
    });

    await selfUpdater.install(update, { userInitiated: false });

    expect(notifyFailed).not.toHaveBeenCalled();
    expect(notifyUpdateAvailable).toHaveBeenCalledWith({
      version: "2.8.0",
      currentVersion: "2.7.0",
      url: releasePageUrl("2.8.0"),
    });
  });

  it("tries again after a failed download", async () => {
    const { selfUpdater, download, notifyDownloaded } = setUp(async () => "2.8.0");

    download.mockRejectedValueOnce(new Error("offline"));
    await selfUpdater.install(update, { userInitiated: false });
    await selfUpdater.install(update, { userInitiated: false });

    expect(download).toHaveBeenCalledTimes(2);
    expect(notifyDownloaded).toHaveBeenCalledOnce();
  });
});
