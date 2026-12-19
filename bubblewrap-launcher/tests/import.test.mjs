import assert from "node:assert/strict";
import {test} from "node:test";
import {readFileSync} from "node:fs";
import {buildLauncher, importLauncher, makePreset, validateProfile} from "../generator.mjs";

const profile = (overrides = {}) => ({
  ...makePreset("bridge"),
  name: "Test user's sandbox ☃", runtime: "selected", shell: "sh",
  home: "/workspace", workdir: "/workspace", mcpHostDir: "$HOME/MCP bridge's folder",
  network: false, pid: false, ipc: true, uts: false, clearenv: false,
  privateIdentity: true, gpu: "nvidia", cudaToolkit: true, dotnetSdk: true,
  wayland: true, x11: true, audio: "both", usb: true, hidraw: true, usbId: "0b05:1866",
  tools: ["ls", "git"], extraTools: "rg jq",
  mounts: [
    {source: "$HOME/space and 'quotes'", target: "/workspace", access: "rw", optional: false},
    {source: "/mnt/media/levels", target: "/courses", access: "ro", optional: true},
    {source: "", target: "/workspace/secret", access: "mask", optional: false}
  ],
  env: [{name: "MY_VAR", value: "literal $(touch /tmp/never) ' ☃"}],
  ...overrides
});
const withoutMetadata = script => script.split("\n").filter(line => !line.startsWith("# gpages-profile-v1: ")).join("\n");

test("embedded profiles round-trip across GPU, runtime, startup and audio settings", () => {
  for (const gpu of ["none", "dri", "nvidia"]) for (const audio of ["none", "pipewire", "pulse", "both"])
    for (const runtime of ["full", "selected"]) for (const launchMode of ["shell", "mcp"]) {
      const p = profile({gpu, audio, runtime, launchMode});
      const script = buildLauncher(p).script;
      const loaded = importLauncher(script);
      assert.equal(loaded.source, "embedded");
      assert.equal(loaded.requiresReview, false);
      assert.deepEqual(loaded.profile, validateProfile(p).profile);
      assert.equal(buildLauncher(loaded.profile).script, script);
      const legacy = importLauncher(withoutMetadata(script));
      assert.equal(legacy.source, "legacy");
      assert.equal(legacy.requiresReview, false);
      assert.equal(withoutMetadata(buildLauncher(legacy.profile).script), withoutMetadata(script));
    }
});
test("actual first-release launcher recovers old settings and warns about changes", () => {
  const script = readFileSync(new URL("./fixtures/legacy-launcher.sh", import.meta.url), "utf8");
  const loaded = importLauncher(script);
  assert.equal(loaded.source, "legacy");
  assert.equal(loaded.requiresReview, true);
  assert.equal(loaded.profile.launchMode, "shell");
  assert.equal(loaded.profile.runtime, "selected");
  assert.equal(loaded.profile.wayland, true);
  assert.equal(loaded.profile.cudaToolkit, true);
  assert.equal(loaded.profile.dotnetSdk, false);
  assert.equal(loaded.profile.privateIdentity, false);
  assert.equal(loaded.profile.clearenv, false);
  assert.equal(loaded.profile.gpu, "nvidia");
  assert.equal(loaded.profile.mounts.find(m => m.target === "/workspace").source, "$HOME/space and 'quotes'");
  assert.equal(loaded.profile.mounts.find(m => m.target === "/courses").optional, true);
  assert.equal(loaded.profile.mounts.find(m => m.target === "/workspace/secret").access, "mask");
  assert.deepEqual(loaded.profile.tools, ["git", "jq", "ls", "rg"]);
});
test("stale or damaged embedded data cannot silently override actual permissions", () => {
  const script = buildLauncher(profile()).script;
  const altered = importLauncher(script.replace("'ro' 1", "'rw' 1"));
  assert.equal(altered.requiresReview, true);
  assert.equal(altered.profile.mounts.find(m => m.target === "/courses").access, "rw");
  const invalid = importLauncher(script.replace(/# gpages-profile-v1: .+/, "# gpages-profile-v1: %broken"));
  assert.equal(invalid.requiresReview, true);
  assert.equal(invalid.source, "legacy");
});
test("custom commands require review; arbitrary scripts and broken structures are rejected", () => {
  const script = buildLauncher(profile()).script;
  assert.equal(importLauncher(script.replace("\nexec bwrap ", "\necho custom >&2\nexec bwrap ")).requiresReview, true);
  assert.throws(() => importLauncher("#!/bin/bash\nexit 0\n"), /not a recognized/);
  assert.throws(() => importLauncher(withoutMetadata(script).replace("bwrap_args=(", "custom_args=(")), /argument block/);
  assert.equal(importLauncher(script.replace(/\n/g, "\r\n")).source, "embedded");
});
test("launcher file picker is wired and JSON import remains available", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const app = readFileSync(new URL("../app.mjs", import.meta.url), "utf8");
  for (const id of ["importLauncher", "launcherFile", "launcherImportMessage", "importProfile"]) {
    assert.ok(html.includes('id="' + id + '"'));
    assert.ok(app.includes('$("' + id + '")'));
  }
  assert.match(app, /importLauncher\(await file\.text\(\)\)/);
  assert.match(app, /recovered\.requiresReview\s*&&/);
});
