import assert from "node:assert/strict";
import { test } from "node:test";
import { workspaceSignalUrl } from "../src/packages/team-client/src/workspace-signal.ts";

test("the browser uses the tile origin for both local and hosted tickets", () => {
  for (const host of ["ws://127.0.0.1:3101", "wss://signal.example.org"]) {
    assert.equal(
      workspaceSignalUrl(`${host}/v1/signal?version=1`, "https://tile.example.org:8443"),
      "wss://tile.example.org:8443/v1/signal?version=1",
    );
  }
});

test("reject unrelated routes, embedded credentials and insecure tiles", () => {
  for (const url of [
    "https://a/v1/signal",
    "ws://a/internal",
    "ws://user@a/v1/signal",
    "ws://a/v1/signal#foo",
  ]) {
    assert.throws(() => workspaceSignalUrl(url, "https://tile.example.org"));
  }
  assert.throws(() => workspaceSignalUrl("ws://a/v1/signal", "http://tile.example.org"));
});
