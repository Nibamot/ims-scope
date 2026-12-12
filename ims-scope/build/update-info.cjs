/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

// Keeps the update files electron-updater reads (latest.yml, latest-mac.yml, latest-linux*.yml)
// true to the files the release actually publishes.
//
//   node build/update-info.cjs rename <dist> <from> <to>    a file was renamed: point at the new name
//   node build/update-info.cjs rehash <dist>                recompute every listed file's SHA-512 and size
//
// The release renames files and signs Windows installers after electron-builder wrote these, so
// without this they would name missing files and carry stale checksums. Each architecture builds
// in its own job; the release workflow merges their update files afterwards.

const { createHash } = require("node:crypto");
const { createReadStream } = require("node:fs");
const { readdir, readFile, stat, writeFile } = require("node:fs/promises");
const path = require("node:path");
const process = require("node:process");
const { dump, load } = require("js-yaml");

const isUpdateInfo = (name) => /^latest(-mac|-linux(-[a-z0-9]+)?)?\.yml$/.test(name);

const updateInfoFiles = async (dir) => (await readdir(dir)).filter(isUpdateInfo).map((name) => path.join(dir, name));

const read = async (file) => load(await readFile(file, "utf8"));

// electron-builder's own layout: lineWidth -1 keeps the base64 checksums on one line
const write = (file, info) => writeFile(file, dump(info, { lineWidth: -1 }));

const sha512 = (file) =>
  new Promise((resolve, reject) => {
    const hash = createHash("sha512");

    createReadStream(file)
      .on("error", reject)
      .on("data", (chunk) => hash.update(chunk))
      .on("end", () => resolve(hash.digest("base64")));
  });

// Top-level path and sha512 describe the first file, for electron-updater's older readers
const withMainFile = (info) => ({ ...info, path: info.files[0].url, sha512: info.files[0].sha512 });

// GitHub replaces spaces in asset names with dots or dashes; the release renames them to dashes
const sameName = (url, name) => url === name || url === name.replaceAll(" ", "-");

async function rename(dist, from, to) {
  for (const file of await updateInfoFiles(dist)) {
    const info = await read(file);
    let changed = false;

    info.files = info.files.map((entry) => {
      if (!sameName(entry.url, from)) {
        return entry;
      }

      changed = true;

      return { ...entry, url: to };
    });

    if (changed) {
      await write(file, withMainFile(info));
      console.log(`${path.basename(file)}: ${from} is now ${to}`);
    }
  }
}

async function rehash(dist) {
  for (const file of await updateInfoFiles(dist)) {
    const info = await read(file);

    info.files = await Promise.all(
      info.files.map(async (entry) => {
        const target = path.join(dist, entry.url);
        const { size } = await stat(target).catch(() => {
          throw new Error(`${path.basename(file)} lists ${entry.url}, which is not in ${dist}`);
        });

        return { ...entry, sha512: await sha512(target), size };
      }),
    );
    await write(file, withMainFile(info));
    console.log(`${path.basename(file)}: rehashed ${info.files.map((entry) => entry.url).join(", ")}`);
  }
}

const [command, ...args] = process.argv.slice(2);

const commands = {
  rename: () => rename(args[0], args[1], args[2]),
  rehash: () => rehash(args[0]),
};

if (!commands[command]) {
  console.error("usage: update-info.cjs rename <dist> <from> <to> | rehash <dist>");
  process.exit(2);
}

commands[command]().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
