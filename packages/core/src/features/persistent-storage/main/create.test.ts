/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loggerInjectionToken } from "@nibamot/logger";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import directoryForUserDataInjectable from "../../../common/app-paths/directory-for-user-data/directory-for-user-data.injectable";
import getConfigurationFileModelInjectable from "../../../common/get-configuration-file-model/get-configuration-file-model.injectable";
import { getDiForUnitTesting } from "../../../main/getDiForUnitTesting";
import createPersistentStorageInjectable from "../common/create.injectable";
import recoverCorruptedPersistentStorageFileInjectable from "./recover-corrupted-file.injectable";

import type { Logger } from "@nibamot/logger";

import type { DiContainer } from "@ogre-tools/injectable";
import type { Mocked } from "vitest";

interface SomeStoreModel {
  value: string;
}

describe("creating persistent storage in main", () => {
  let di: DiContainer;
  let cwd: string;
  let filePath: string;
  let fromStore: ReturnType<typeof vi.fn<(data: Partial<SomeStoreModel>) => void>>;
  let loggerMock: Mocked<Logger>;

  const createStorage = (recoverCorruptedFile?: boolean) =>
    di.inject(createPersistentStorageInjectable)<SomeStoreModel>(
      {
        configName: "some-store",
        projectVersion: "1.0.0",
        defaults: { value: "default" },
        fromStore,
        toJSON: () => ({ value: "current" }),
      },
      { recoverCorruptedFile },
    );

  const loadStorage = async () => {
    createStorage(true).loadAndStartSyncing();
  };

  beforeEach(() => {
    cwd = fs.mkdtempSync(path.join(os.tmpdir(), "freelens-create-persistent-storage-"));
    filePath = path.join(cwd, "some-store.json");
    di = getDiForUnitTesting();
    di.unoverride(getConfigurationFileModelInjectable);
    di.permitSideEffects(getConfigurationFileModelInjectable);
    di.unoverride(recoverCorruptedPersistentStorageFileInjectable);
    di.permitSideEffects(recoverCorruptedPersistentStorageFileInjectable);
    di.override(directoryForUserDataInjectable, () => cwd);
    fromStore = vi.fn();
    loggerMock = {
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
      debug: vi.fn(),
      silly: vi.fn(),
    };
    di.override(loggerInjectionToken, () => loggerMock);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(cwd, { recursive: true, force: true });
  });

  it.each([
    ["empty", ""],
    ["invalid JSON", "{invalid"],
    ["JSON after a byte order mark", `\ufeff${JSON.stringify({ value: "from-file" })}`],
  ])("recovers a core store when its file is %s", async (_description, contents) => {
    fs.writeFileSync(filePath, contents);

    await loadStorage();

    expect(fromStore).toHaveBeenCalledWith({ value: "default" });

    const backupFiles = fs.readdirSync(cwd).filter((name) => name.startsWith("some-store.json.broken-"));

    expect(backupFiles).toHaveLength(1);
    const backupPath = path.join(cwd, backupFiles[0]);

    expect(fs.readFileSync(backupPath, "utf-8")).toBe(contents);
    expect(loggerMock.warn).toHaveBeenCalledOnce();
    expect(loggerMock.warn).toHaveBeenCalledWith(expect.stringContaining(filePath));
    expect(loggerMock.warn).toHaveBeenCalledWith(expect.stringContaining(backupPath));
  });

  it("loads a valid core store file without backing it up", async () => {
    fs.writeFileSync(filePath, JSON.stringify({ value: "from-file" }));

    await loadStorage();

    expect(fromStore).toHaveBeenCalledWith({ value: "from-file" });
    expect(fs.readdirSync(cwd).filter((name) => name.startsWith("some-store.json.broken-"))).toEqual([]);
    expect(loggerMock.warn).not.toHaveBeenCalled();
  });

  it("logs and keeps the conf error when a corrupt core store file cannot be moved aside", async () => {
    const renameError = Object.assign(new Error("some rename error"), { code: "EBUSY" });

    fs.writeFileSync(filePath, "{invalid");
    vi.spyOn(fs, "renameSync").mockImplementation(() => {
      throw renameError;
    });

    await expect(loadStorage()).rejects.toThrow(SyntaxError);
    expect(loggerMock.error).toHaveBeenCalledWith(expect.stringContaining(filePath), renameError);
    expect(fs.readFileSync(filePath, "utf-8")).toBe("{invalid");
  });

  it("keeps the conf error for a store that does not recover its file, as extension stores do", () => {
    fs.writeFileSync(filePath, "{invalid");

    expect(() => createStorage().loadAndStartSyncing()).toThrow(SyntaxError);
    expect(fs.readFileSync(filePath, "utf-8")).toBe("{invalid");
    expect(fs.readdirSync(cwd).filter((name) => name.startsWith("some-store.json.broken-"))).toEqual([]);
  });
});
