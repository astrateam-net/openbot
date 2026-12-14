import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

function fixture(t) {
  const root = fs.mkdtempSync(join(tmpdir(), "openbot-overlay-"));
  t.after(() => fs.rmSync(root, { force: true, recursive: true }));
  const path = (p) => join(root, p);
  for (const dir of ["src/pkg", "lib/openbot", "patches", "scripts"]) {
    fs.mkdirSync(path(dir), { recursive: true });
  }
  fs.copyFileSync(join(import.meta.dirname, "overlay.mjs"), path("scripts/overlay.mjs"));
  const write = (p, value) => fs.writeFileSync(path(p), value);
  const read = (p) => fs.readFileSync(path(p), "utf8");
  const git = (...args) => execFileSync("git", args, { cwd: path("lib/openbot") });
  git("init", "-q");
  write("lib/openbot/existing", "upstream\n");
  git("add", "existing");
  git(
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.com",
    "-c",
    "commit.gpgsign=false",
    "commit",
    "-qm",
    "base",
  );
  write(".quiltrc", "QUILT_PATCHES=patches\n");
  write("patches/series", "example.diff\n");
  write(
    "patches/example.diff",
    "--- /dev/null\n+++ b/lib/openbot/patched\n@@ -0,0 +1 @@\n+owned\n",
  );
  write("src/pkg/file", "first");
  const run = (action, rejected) => {
    const { status, stderr } = spawnSync(process.execPath, ["scripts/overlay.mjs", action], {
      cwd: root,
      encoding: "utf8",
    });
    if (rejected) {
      assert.notEqual(status, 0);
      assert.match(stderr, rejected);
    } else assert.equal(status, 0, stderr);
  };
  return { path, read, write, run };
}

test("apply reconciles edits and removals, pop leaves unrelated files", (t) => {
  const { path, read, write, run } = fixture(t);
  run("check");
  assert.ok(!fs.existsSync(path("lib/openbot/pkg/file")));
  run("apply");
  run("apply");
  write("src/pkg/file", "second");
  write("src/pkg/extra", "transient");
  write("lib/openbot/pkg/local", "mine");
  run("apply");
  assert.equal(read("lib/openbot/pkg/file"), "second");
  fs.unlinkSync(path("src/pkg/extra"));
  run("apply");
  assert.ok(!fs.existsSync(path("lib/openbot/pkg/extra")));
  run("pop");
  run("pop");
  assert.ok(!fs.existsSync(path("lib/openbot/pkg/file")));
  assert.equal(read("lib/openbot/pkg/local"), "mine");
});

test("reject patch, tracked and untracked collisions before copying", (t) => {
  const { path, write, run } = fixture(t);
  write("src/patched", "collision");
  run("check", /Quilt patch/);
  fs.unlinkSync(path("src/patched"));
  write("src/existing", "collision");
  run("apply", /Upstream owns/);
  fs.unlinkSync(path("src/existing"));
  write("lib/openbot/local", "mine");
  write("src/local", "collision");
  run("apply", /local file/);
  assert.ok(!fs.existsSync(path("lib/openbot/pkg/file")));
});

test("protect edited copies even after their source is deleted", (t) => {
  const { path, read, write, run } = fixture(t);
  run("apply");
  write("lib/openbot/pkg/file", "editor changes");
  fs.unlinkSync(path("src/pkg/file"));
  run("apply", /local file/);
  run("pop", /local file/);
  assert.equal(read("lib/openbot/pkg/file"), "editor changes");
});

test("refuse source and destination symlinks", (t) => {
  const { path, run } = fixture(t);
  fs.symlinkSync("pkg/file", path("src/link"));
  run("apply", /symlink/);
  fs.unlinkSync(path("src/link"));
  fs.symlinkSync(path("src/pkg"), path("lib/openbot/pkg"));
  run("apply", /symlink/);
});
