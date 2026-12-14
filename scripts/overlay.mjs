#!/usr/bin/env node
// Quilt edits upstream files. Only this overlay owns new files under lib/openbot.
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import * as fs from "node:fs";
import { dirname, join, resolve } from "node:path";

process.chdir(resolve(import.meta.dirname, ".."));
const upstream = "lib/openbot";
const manifest = ".overlay.json";
const stat = (path) => fs.lstatSync(path, { throwIfNoEntry: false });
function fail(message) {
  throw new Error(message);
}

function checkPath(path) {
  let prefix = "";
  for (const part of path.split("/")) {
    if (!part || part === "." || part === ".." || part.toLowerCase() === ".git") {
      fail(`Unsafe path: ${path}`);
    }
    prefix = join(prefix, part);
    if (stat(prefix)?.isSymbolicLink()) fail(`Refusing symlink: ${prefix}`);
  }
}

// Include executable permissions in the receipt. Refuse special files even on pop.
function fingerprint(file) {
  const info = stat(file);
  if (!info) return null;
  if (!info.isFile()) fail(`Expected a regular file: ${file}`);
  return createHash("sha256")
    .update(String(info.mode & 0o777))
    .update(":")
    .update(fs.readFileSync(file))
    .digest("hex");
}

function sources(dir, files = new Map()) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    checkPath(path);
    if (entry.isDirectory()) sources(path, files);
    else files.set(path.slice("src/".length), fingerprint(path));
  }
  return files;
}

function ownership(paths) {
  // Hooks may inherit the outer repository's index.
  const env = { ...process.env, QUILTRC: resolve(".quiltrc") };
  for (const key of [
    "GIT_DIR",
    "GIT_WORK_TREE",
    "GIT_INDEX_FILE",
    "GIT_COMMON_DIR",
    "GIT_OBJECT_DIRECTORY",
  ]) {
    delete env[key];
  }
  const run = (command, ...args) =>
    execFileSync(command, args, { env, encoding: "utf8", maxBuffer: 16 << 20 }).trimEnd();
  const git = (...args) => run("git", "-C", upstream, ...args);
  if (git("rev-parse", "--show-toplevel") !== fs.realpathSync(upstream)) {
    fail("Initialize lib/openbot first");
  }
  const tracked = new Set(git("ls-files", "-z", "--with-tree=HEAD").split("\0"));
  for (const path of paths) {
    if (tracked.has(path)) fail(`Upstream owns ${path}`);
  }
  for (const patch of run("quilt", "series").split("\n").filter(Boolean)) {
    for (const file of run("quilt", "files", patch).split("\n")) {
      if (file.startsWith(`${upstream}/`) && paths.has(file.slice(upstream.length + 1))) {
        fail(`Quilt patch ${patch} owns ${file}`);
      }
    }
  }
}

function main(action) {
  if (!["check", "apply", "pop"].includes(action)) fail("Usage: scripts/overlay check|apply|pop");
  checkPath(manifest);
  checkPath(upstream);
  const old = stat(manifest)
    ? new Map(Object.entries(JSON.parse(fs.readFileSync(manifest, "utf8"))))
    : new Map();
  if (action === "pop" && !old.size) return;
  checkPath("src");
  const next = action === "pop" ? new Map() : sources("src");
  const paths = new Set([...old.keys(), ...next.keys()]);
  ownership(paths);
  // Preflight the entire set before changing anything, including obsolete copies.
  const changes = [];
  for (const path of paths) {
    const dest = `${upstream}/${path}`;
    checkPath(dest);
    const current = fingerprint(dest);
    if (current && current !== old.get(path)) {
      fail(`Refusing to overwrite or remove local file ${dest}. Save your edits first.`);
    }
    if (current !== (next.get(path) ?? null)) changes.push(path);
  }
  if (action !== "check") {
    for (const path of changes) {
      const dest = join(upstream, path);
      if (!next.has(path)) {
        fs.unlinkSync(dest);
        continue;
      }
      fs.mkdirSync(dirname(dest), { recursive: true });
      // Replace atomically, without writing through an existing hard link.
      const temp = `${dest}.${randomUUID()}`;
      fs.copyFileSync(join("src", path), temp, fs.constants.COPYFILE_EXCL);
      fs.renameSync(temp, dest);
    }
    if (next.size) {
      const temp = `${manifest}.${randomUUID()}`;
      fs.writeFileSync(temp, JSON.stringify(Object.fromEntries(next), null, 2), { flag: "wx" });
      fs.renameSync(temp, manifest);
    } else if (old.size) {
      fs.unlinkSync(manifest);
    }
  }
  console.log(`overlay ${action}: ${paths.size} paths`);
}

try {
  main(process.argv[2]);
} catch (error) {
  console.error(`overlay: ${error.message}`);
  process.exitCode = 1;
}
