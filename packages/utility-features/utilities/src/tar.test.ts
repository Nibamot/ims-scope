/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { create } from "tar";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { listTarEntries, readFileFromTar } from "./tar";

describe("tar helpers", () => {
  let directory: string;
  let tarPath: string;

  const manifestPath = path.join("package", "package.json");
  const manifest = { name: "some-extension", main: "dist/main.js" };

  beforeEach(async () => {
    directory = await mkdtemp(path.join(tmpdir(), "tar-helpers-"));
    tarPath = path.join(directory, "extension.tgz");

    await mkdir(path.join(directory, "package", "dist"), { recursive: true });
    await writeFile(path.join(directory, manifestPath), JSON.stringify(manifest));
    await writeFile(path.join(directory, "package", "empty.txt"), "");
    await writeFile(path.join(directory, "package", "broken.json"), "{ not json");
    // Larger than a single read, so that the content arrives in several chunks
    await writeFile(path.join(directory, "package", "dist", "main.js"), "0123456789".repeat(100_000));

    await create({ file: tarPath, cwd: directory, gzip: true }, [
      "package/package.json",
      "package/empty.txt",
      "package/broken.json",
      "package/dist/main.js",
    ]);
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it("lists the entries in archive order", async () => {
    expect(await listTarEntries(tarPath)).toEqual([
      manifestPath,
      path.join("package", "empty.txt"),
      path.join("package", "broken.json"),
      path.join("package", "dist", "main.js"),
    ]);
  });

  it("reads a file as a buffer", async () => {
    const content = await readFileFromTar({ tarPath, filePath: manifestPath });

    expect(Buffer.isBuffer(content)).toBe(true);
    expect(content.toString("utf8")).toBe(JSON.stringify(manifest));
  });

  it("reads a file as JSON", async () => {
    expect(await readFileFromTar({ tarPath, filePath: manifestPath, parseJson: true })).toEqual(manifest);
  });

  it("reads the whole content of a large file", async () => {
    const content = await readFileFromTar({ tarPath, filePath: path.join("package", "dist", "main.js") });

    expect(content.toString("utf8")).toBe("0123456789".repeat(100_000));
  });

  it("rejects when the file is not in the archive", async () => {
    await expect(readFileFromTar({ tarPath, filePath: "missing.json" })).rejects.toThrow("Not found");
  });

  it("rejects when the file is not valid JSON", async () => {
    await expect(
      readFileFromTar({ tarPath, filePath: path.join("package", "broken.json"), parseJson: true }),
    ).rejects.toThrow(SyntaxError);
  });

  it("rejects when the archive does not exist", async () => {
    const missing = path.join(directory, "missing.tgz");

    await expect(listTarEntries(missing)).rejects.toThrow("ENOENT");
    await expect(readFileFromTar({ tarPath: missing, filePath: manifestPath })).rejects.toThrow("ENOENT");
  });
});
