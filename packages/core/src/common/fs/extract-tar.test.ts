/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { lstat, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createContainer } from "@ogre-tools/injectable";
import { create } from "tar";
import getDirnameOfPathInjectable from "../path/get-dirname.injectable";
import extractTarInjectable from "./extract-tar.injectable";

import type { ExtractTar } from "./extract-tar.injectable";

describe("extract-tar", () => {
  let directory: string;
  let source: string;
  let target: string;
  let tarPath: string;
  let extractTar: ExtractTar;

  beforeEach(async () => {
    directory = await mkdtemp(path.join(tmpdir(), "extract-tar-"));
    source = path.join(directory, "source");
    target = path.join(directory, "target");
    tarPath = path.join(directory, "extension.tgz");

    await mkdir(path.join(source, "package", "dist"), { recursive: true });
    await mkdir(target);
    await writeFile(path.join(source, "package", "package.json"), "{}");
    await writeFile(path.join(source, "package", "dist", "main.js"), "some-code");

    const di = createContainer("irrelevant");

    di.register(extractTarInjectable, getDirnameOfPathInjectable);
    di.permitSideEffects(extractTarInjectable);
    di.permitSideEffects(getDirnameOfPathInjectable);
    extractTar = di.inject(extractTarInjectable);
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it("extracts into the given directory", async () => {
    await create({ file: tarPath, cwd: source, gzip: true }, ["package"]);
    await extractTar(tarPath, { cwd: target });

    expect(await readFile(path.join(target, "package", "dist", "main.js"), "utf8")).toBe("some-code");
  });

  it("extracts next to the archive by default", async () => {
    await create({ file: tarPath, cwd: source, gzip: true }, ["package"]);
    await extractTar(tarPath);

    expect(await readFile(path.join(directory, "package", "package.json"), "utf8")).toBe("{}");
  });

  // Creating symlinks on Windows needs a privilege the test runner may not have
  it.skipIf(process.platform === "win32")(
    "does not create a link that leaves the directory through another link",
    async () => {
      // "a/b/up" points at the archive root, so "a/b/up/.." is outside of it
      // although the path looks contained when only its text is checked.
      await mkdir(path.join(source, "a", "b"), { recursive: true });
      await symlink("../..", path.join(source, "a", "b", "up"));
      await symlink("a/b/up/..", path.join(source, "escape"));
      await create({ file: tarPath, cwd: source, gzip: true }, ["a", "escape"]);

      await extractTar(tarPath, { cwd: target }).catch(() => undefined);

      await expect(lstat(path.join(target, "escape"))).rejects.toThrow("ENOENT");
    },
  );
});
