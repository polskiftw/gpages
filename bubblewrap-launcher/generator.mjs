// Client-side Bubblewrap launcher generator. No data leaves the browser.
export const GENERATOR_VERSION = "20261219-import";
export const TOOL_GROUPS = Object.freeze({
  basic: ["ls", "cat", "cp", "mv", "rm", "mkdir", "find", "grep", "sed", "awk", "readlink", "realpath", "tar"],
  development: ["git", "make", "gcc", "g++", "pkg-config", "cmake", "ninja", "clang"],
  languages: ["python3", "node", "java", "javac", "ruby"],
  network: ["curl", "wget", "ssh", "rsync"],
  gpu: ["nvidia-smi", "nvcc"]
});

const BASE = {
  name: "My sandbox",
  network: false,
  runtime: "full",
  shell: "bash",
  launchMode: "mcp",
  mcpHostDir: "$HOME/Documents/gentoo-shell-mcp",
  workdir: "/workspace",
  home: "/home/sandbox",
  gpu: "none",
  cudaToolkit: false,
  dotnetSdk: false,
  wayland: false,
  x11: false,
  audio: "none",
  usb: false,
  hidraw: false,
  usbId: "",
  pid: true,
  ipc: true,
  uts: true,
  clearenv: true,
  privateIdentity: true,
  mounts: [],
  tools: ["ls", "cat", "git", "python3"],
  extraTools: "",
  env: []
};

export function makePreset(id = "empty") {
  const p = structuredClone(BASE);
  if (id === "empty") {
    p.launchMode = "shell";
    p.privateIdentity = false;
  } else if (id === "bridge") {
    p.home = "/workspace";
    p.name = "Gentoo shell bridge";
    p.network = true;
    // Do not expose the MCP server as a writable workspace.
    // Users add a separate project mount if they need persistent storage.
    p.tools = [...TOOL_GROUPS.basic, ...TOOL_GROUPS.development, "python3", "node"];
  } else if (id === "minecraft") {
    p.home = "/workspace";
    p.name = "Minecraft + CUDA";
    p.network = true;
    p.gpu = "nvidia";
    p.cudaToolkit = true;
    p.mounts = [
      {source: "$HOME/Documents/minecraft-dev", target: "/workspace", access: "rw", optional: false},
      {source: "$HOME/.local/share/PrismLauncher", target: "/minecraft/prism/native", access: "rw", optional: true}
    ];
    p.tools = [...TOOL_GROUPS.basic, ...TOOL_GROUPS.development, "python3", "java", "javac", "nvcc", "nvidia-smi"];
  } else if (id === "developer") {
    p.home = "/workspace";
    p.name = "Development workspace";
    p.network = true;
    p.mounts = [
      {source: "$HOME/Documents/sandbox-work", target: "/workspace", access: "rw", optional: false}
    ];
    p.tools = [...TOOL_GROUPS.basic, ...TOOL_GROUPS.development, ...TOOL_GROUPS.languages];
  } else if (id !== "empty") {
    throw new Error("Unknown preset: " + id);
  }
  return p;
}

const hasControls = (s) => /[\x00-\x1f\x7f]/.test(s);
const cleanPath = (s) => s === "/" ? s : s.replace(/\/+$/, "");
// Compare common HOME spellings without executing shell expansion.
const comparableHostPath = (path) => cleanPath(String(path || "")
  .replace(/^~(?=\/|$)/, "$HOME")
  .replace(/^\$\{HOME\}(?=\/|$)/, "$HOME"));
function isTargetPath(s) {
  return typeof s === "string" && s.startsWith("/") && !hasControls(s) &&
    !s.split("/").some((part) => part === "." || part === "..") && !s.includes("//");
}
function isHostPath(s) {
  return typeof s === "string" && (s.startsWith("/") || s === "~" || s.startsWith("~/") ||
    s === "$HOME" || s.startsWith("$HOME/") ||
    s === "${HOME}" || s.startsWith("${HOME}/")) && !hasControls(s);
}
const depth = (path) => path.split("/").filter(Boolean).length;
const shellQuote = (s) => "'" + String(s).replace(/'/g, "'\\''") + "'";

export function validateProfile(input) {
  const errors = [];
  const warnings = [];
  const p = {...structuredClone(BASE), ...(input || {})};
  p.mounts = Array.isArray(p.mounts) ? p.mounts : [];
  p.tools = Array.isArray(p.tools) ? p.tools : [];
  p.env = Array.isArray(p.env) ? p.env : [];
  p.privateIdentity = Boolean(p.privateIdentity);

  if (typeof p.name !== "string" || !p.name.trim() || hasControls(p.name)) errors.push("Give this launcher a one-line name.");
  if (!["full", "selected"].includes(p.runtime)) errors.push("Choose a valid system tool mode.");
  if (!["bash", "sh"].includes(p.shell)) errors.push("Choose Bash or sh.");
  if (!["shell", "mcp"].includes(p.launchMode)) errors.push("Choose an MCP bridge or interactive-shell startup mode.");
  if (p.launchMode === "mcp" && !isHostPath(p.mcpHostDir)) errors.push("MCP server host folder must be an absolute path, ~/path, or $HOME/path.");
  if (!["none", "dri", "nvidia"].includes(p.gpu)) errors.push("Choose a valid GPU mode.");
  if (!["none", "pipewire", "pulse", "both"].includes(p.audio)) errors.push("Choose a valid audio mode.");
  if (typeof p.dotnetSdk !== "boolean") errors.push(".NET SDK access must be true or false.");
  if (typeof p.x11 !== "boolean") errors.push("X11/XWayland access must be true or false.");
  if (typeof p.usb !== "boolean" || typeof p.hidraw !== "boolean") errors.push("USB and HID access must be true or false.");
  if (typeof p.usbId !== "string" || (p.usbId.trim() && !/^[0-9a-f]{4}:[0-9a-f]{4}$/i.test(p.usbId.trim()))) {
    errors.push("USB device filter must be empty or a vendor:product ID (four hexadecimal digits each, e.g. 0b05:1866).");
  } else {
    p.usbId = p.usbId.trim().toLowerCase();
  }
  const deviceAccess = p.usb === true || p.hidraw === true;
  const audioEnabled = p.audio !== "none";
  const inRun = (s) => s === "/run" || s.startsWith("/run/");
  const dotnetPath = "/opt/dotnet-sdk-bin-10.0";
  const inDotnet = (s) => s === dotnetPath || s.startsWith(dotnetPath + "/");
  const x11Paths = ["/tmp/.X11-unix", "/tmp/.bwrap-xauthority"];
  const inX11 = (s) => x11Paths.some(path => s === path || s.startsWith(path + "/"));
  if (!isTargetPath(p.workdir) || p.workdir === "/") errors.push("Working directory must be an absolute sandbox path.");
  if (!isTargetPath(p.home) || p.home === "/") errors.push("HOME must be an absolute sandbox path.");
  p.workdir = cleanPath(String(p.workdir || ""));
  p.home = cleanPath(String(p.home || ""));
  if (p.workdir === "/proc" || p.workdir === "/dev" || p.home === "/proc" || p.home === "/dev") errors.push("HOME and workdir cannot be /proc or /dev.");
  if (audioEnabled && (inRun(p.home) || inRun(p.workdir))) errors.push("Audio passthrough reserves /run for the private session runtime; choose HOME and workdir outside /run.");
  if (p.x11 && (inX11(p.home) || inX11(p.workdir))) errors.push("X11/XWayland passthrough reserves /tmp/.X11-unix and /tmp/.bwrap-xauthority; choose another HOME or working directory.");
  if (p.dotnetSdk && (inDotnet(p.home) || inDotnet(p.workdir))) errors.push("Automatic .NET SDK access reserves " + dotnetPath + "; choose HOME and workdir elsewhere.");
  if (p.mounts.length > 150) errors.push("Too many mounts (maximum 150).");

  const destinations = new Set();
  const reserved = new Set(["/", "/usr", "/bin", "/sbin", "/lib", "/lib64", "/lib32", "/etc", "/dev", "/proc", "/sys", "/tmp"]);
  const normalized = [];
  p.mounts.forEach((raw, i) => {
    const m = {...raw};
    m.target = typeof m.target === "string" ? cleanPath(m.target) : "";
    m.access = m.access || "ro";
    m.optional = Boolean(m.optional);
    if (!["rw", "ro", "mask"].includes(m.access)) errors.push("Mount " + (i + 1) + ": invalid permission.");
    if (!isTargetPath(m.target)) errors.push("Mount " + (i + 1) + ": sandbox path must be absolute, without . or .. segments.");
    if (reserved.has(m.target)) errors.push("Mount " + (i + 1) + ": " + m.target + " is reserved for the sandbox runtime.");
    if (audioEnabled && inRun(m.target)) errors.push("Mount " + (i + 1) + ": audio passthrough reserves /run for the private session runtime. Use a different destination.");
    if (p.x11 && inX11(m.target)) errors.push("Mount " + (i + 1) + ": conflicts with automatic X11/XWayland passthrough. Remove the manual mount.");
    if (deviceAccess && (m.target === "/dev/bus" && p.usb ||
        p.usb && (m.target === "/dev/bus/usb" || m.target.startsWith("/dev/bus/usb/")) ||
        p.hidraw && /^\/dev\/hidraw[0-9]+(?:\/|$)/.test(m.target))) {
      errors.push("Mount " + (i + 1) + ": conflicts with automatic USB/HID device access. Remove the manual device mount.");
    }
    if (p.dotnetSdk && (inDotnet(m.target) || dotnetPath.startsWith(m.target + "/"))) errors.push("Mount " + (i + 1) + ": conflicts with automatic .NET SDK access. Remove the overlapping manual mount.");
    if (destinations.has(m.target)) errors.push("Mount " + (i + 1) + ": duplicate sandbox destination " + m.target + ".");
    if (p.launchMode === "mcp" && (m.target === "/opt" || m.target === "/opt/mcp")) errors.push("Mount " + (i + 1) + ": /opt/mcp is reserved for the automatically mounted MCP server.");
    destinations.add(m.target);
    if (m.access !== "mask") {
      m.source = typeof m.source === "string" ? m.source : "";
      if (!isHostPath(m.source)) errors.push("Mount " + (i + 1) + ": host path must be absolute or start with ~/ or $HOME/.");
      if (m.access === "rw" && (m.source === "$HOME" || m.source === "~" || m.source === "/home")) {
        warnings.push("Mount " + (i + 1) + " gives writable access to a very broad home directory.");
      }
    } else {
      m.source = "";
      m.optional = false;
    }
    normalized.push(m);
  });
  p.mounts = normalized.sort((a, b) => depth(a.target) - depth(b.target));

  const tools = [...p.tools, ...String(p.extraTools || "").split(/[,\s]+/).filter(Boolean)];
  const toolSet = new Set();
  for (const tool of tools) {
    if (typeof tool !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.+-]*$/.test(tool)) {
      errors.push("Tool names must be simple command names (letters, numbers, +, -, _, .).");
    } else toolSet.add(tool);
  }
  p.tools = [...toolSet].sort();

  const envKeys = new Set();
  p.env = p.env.map((raw, i) => {
    const e = {name: String(raw?.name || "").trim(), value: String(raw?.value ?? "")};
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(e.name)) errors.push("Environment row " + (i + 1) + ": invalid variable name.");
    if (hasControls(e.value)) errors.push("Environment row " + (i + 1) + ": values must be one line.");
    if (envKeys.has(e.name)) errors.push("Environment variable " + e.name + " is duplicated.");
    envKeys.add(e.name);
    if (p.x11 && ["DISPLAY", "XAUTHORITY"].includes(e.name)) {
      errors.push("Environment variable " + e.name + " is managed by session passthrough. Remove the custom override.");
    }
    if (audioEnabled && (e.name === "XDG_RUNTIME_DIR" ||
        (["pipewire", "both"].includes(p.audio) && ["PIPEWIRE_RUNTIME_DIR", "PIPEWIRE_REMOTE"].includes(e.name)) ||
        (["pulse", "both"].includes(p.audio) && e.name === "PULSE_SERVER") ||
        (p.wayland && ["WAYLAND_DISPLAY", "XDG_SESSION_TYPE"].includes(e.name)))) {
      errors.push("Environment variable " + e.name + " is managed by session passthrough. Remove the custom override.");
    }
    if (p.dotnetSdk && ["DOTNET_ROOT", "DOTNET_ROOT_X64", "PATH"].includes(e.name)) errors.push("Environment variable " + e.name + " is managed by automatic .NET SDK access. Remove the custom override.");
    if (["HOME", "PATH", "PWD"].includes(e.name)) warnings.push("Overriding " + e.name + " can break shell setup.");
    return e;
  });

  if (p.launchMode === "mcp") {
    const mcpSource = comparableHostPath(p.mcpHostDir);
    for (const m of p.mounts) {
      if (m.access !== "rw" || !isHostPath(m.source)) continue;
      const writableSource = comparableHostPath(m.source);
      if (writableSource === "/" || mcpSource === writableSource || mcpSource.startsWith(writableSource + "/")) {
        warnings.push("Read/write mount at " + m.target + " grants writable access to the MCP server host directory despite its read-only /opt/mcp mount. Use a separate project workspace.");
      }
    }
  }
  if (p.launchMode === "mcp" && p.runtime === "selected") warnings.push("MCP mode works best with the full host toolset; selected-tools mode may omit Python interpreter helpers or program dependencies.");
  if (p.runtime === "selected") warnings.push("Selected tools mode is best-effort, not a strict execution whitelist: interpreters, shared libraries, and scripts can still execute other code. Complex tools may need full runtime.");
  if (p.network) warnings.push("Network ON shares the host network namespace; it is not an outbound-only firewall.");
  if (p.gpu !== "none") warnings.push("GPU device access exposes real host hardware interfaces and increases sandbox privileges.");
  if (p.usb === true) warnings.push(p.usbId ? "USB access exposes raw USB device nodes matching " + p.usbId + "; device commands can change hardware state." : "USB access exposes the entire host USB bus, potentially including keyboards, storage, and security devices.");
  if (p.hidraw === true) warnings.push(p.usbId ? "Raw HID access exposes HID interfaces of USB devices matching " + p.usbId + "; reports can read or change hardware state." : "Raw HID access exposes every detected host hidraw device, potentially including keyboards and other sensitive input devices.");
  if (deviceAccess) warnings.push("USB/HID access also exposes read-only sysfs hardware discovery metadata (not limited to the ID filter). Host device permissions still apply; use appropriate host udev permissions, not root. Filtered devices and hidraw nodes are discovered at launch; restart after reconnecting them.");
  if (p.dotnetSdk && p.runtime === "selected") warnings.push(".NET SDK access exposes the SDK executables and tools; full system runtime mode is recommended for build dependencies.");
  if (p.cudaToolkit && p.gpu !== "nvidia") warnings.push("CUDA toolkit access does not itself grant NVIDIA GPU device access.");
  if (p.wayland) warnings.push("Wayland socket access permits interaction with the desktop session, not merely GPU compute.");
  if (p.x11) warnings.push("X11/XWayland access exposes the selected X server and may allow observing or injecting input, capturing X11 windows, or copying the X authentication cookie. Read-only mounts do not restrict X11 protocol permissions. Enable only for trusted applications.");
  if (audioEnabled) warnings.push("Audio socket access may allow playback, microphone or monitor recording, and control of the host audio session. Read-only socket mounts do not restrict protocol permissions.");
  if (!p.clearenv) warnings.push("Inherited host environment variables may expose credentials and private settings.");
  if (!p.privateIdentity && p.launchMode === "mcp") warnings.push("The MCP bridge will see your host passwd/group/hosts files. Enable private sandbox identity files to make account lookups agree with the sandbox HOME.");
  const homeMount = p.mounts.filter((m) => p.home === m.target || p.home.startsWith(m.target + "/")).at(-1);
  if (homeMount?.access === "ro") {
    warnings.push("HOME (" + p.home + ") is under a read-only mount (" + homeMount.target + "). Programs cannot create files directly in HOME; choose read/write for this mount or use a separate writable HOME.");
  }
  if (p.mounts.length === 0) warnings.push("No host folders are shared. /workspace exists but is temporary.");
  if (p.mounts.some((m) => m.access === "rw")) warnings.push("Read/write mounts can change or delete real host files, including their contents.");
  return {profile: p, errors, warnings};
}

export function buildLauncher(input) {
  const {profile: p, errors, warnings} = validateProfile(input);
  if (errors.length) throw new Error(errors.join("\n"));
  const lines = [
    "#!/usr/bin/env bash",
    "# Generated by the gpages Bubblewrap Launcher Generator.",
    "# Generator revision: " + GENERATOR_VERSION,
    "# Profile: " + p.name,
    "# Inspect this file before running it. It executes with your host user privileges.",
    "set -Eeuo pipefail",
    "",
    "command -v bwrap >/dev/null 2>&1 || { echo 'Error: install bubblewrap (bwrap) first.' >&2; exit 1; }",
    ": \"@@{HOME:?HOME must be set on the host}\"",
    "",
    "bwrap_args=(",
    "  --die-with-parent",
    "  --new-session",
    "  --unshare-user",
    p.clearenv ? "  --clearenv" : "",
    p.pid ? "  --unshare-pid" : "",
    p.ipc ? "  --unshare-ipc" : "",
    p.uts ? "  --unshare-uts" : "",
    p.network ? "" : "  --unshare-net",
    "  --proc /proc",
    "  --dev /dev",
    "  --tmpfs /tmp",
    "  --dir /etc",
    ")",
    "",
  ].filter(Boolean);
  if (p.runtime === "full") {
    lines.push(
      "# Host system executables are available read-only.",
      "for path in /usr /bin /sbin /lib /lib64 /lib32; do",
      "  if [[ -L \"$path\" ]]; then",
      "    bwrap_args+=(--symlink \"$(readlink \"$path\")\" \"$path\")",
      "  elif [[ -d \"$path\" ]]; then",
      "    bwrap_args+=(--ro-bind \"$path\" \"$path\")",
      "  fi",
      "done"
    );
  } else {
    lines.push(
      "# Selected executables (best-effort, not a security whitelist).",
      "bwrap_args+=(--dir /usr --dir /usr/bin --dir /usr/sbin)",
      "for path in /usr/lib /usr/lib64 /lib /lib64 /lib32; do",
      "  if [[ -L \"$path\" ]]; then",
      "    bwrap_args+=(--symlink \"$(readlink \"$path\")\" \"$path\")",
      "  elif [[ -d \"$path\" ]]; then",
      "    bwrap_args+=(--ro-bind \"$path\" \"$path\")",
      "  fi",
      "done",
      "# /usr/share is needed by many utilities, interpreters, and compilers.",
      "[[ ! -d /usr/share ]] || bwrap_args+=(--ro-bind /usr/share /usr/share)",
      "# Gentoo and other merged-/usr distros use compatibility paths.",
      "for path in /bin /sbin; do",
      "  if [[ -L \"$path\" ]]; then",
      "    bwrap_args+=(--symlink \"$(readlink \"$path\")\" \"$path\")",
      "  else",
      "    bwrap_args+=(--dir \"$path\")",
      "  fi",
      "done",
      "mount_tool() {",
      "  local tool=\"$1\" src",
      "  if ! src=\"$(type -P \"$tool\")\" || [[ ! -f \"$src\" ]]; then",
      "    echo \"Error: selected tool '$tool' is not installed on the host.\" >&2",
      "    exit 1",
      "  fi",
      "  bwrap_args+=(--ro-bind \"$src\" \"/usr/bin/$tool\")",
      "}",
      "# Core interpreters are always needed for shells and shebang scripts.",
      "mount_tool bash",
      "mount_tool sh",
      "mount_tool env"
    );
    for (const tool of p.tools.filter((t) => !["bash", "sh", "env"].includes(t))) {
      lines.push("mount_tool " + shellQuote(tool));
    }
  }
  if (p.privateIdentity) {
    const loginShell = p.runtime === "selected"
      ? (p.shell === "bash" ? "/usr/bin/bash" : "/usr/bin/sh")
      : (p.shell === "bash" ? "/bin/bash" : "/bin/sh");
    lines.push(
      "# Generate private /etc/passwd, /etc/group, and /etc/hosts in memory.",
      "# --ro-bind-data reads inherited file descriptors; no host files are created.",
      "sandbox_user=\"$(id -un)\"",
      "sandbox_group=\"$(id -gn)\"",
      "sandbox_uid=\"$(id -u)\"",
      "sandbox_gid=\"$(id -g)\"",
      "if [[ \"$sandbox_user\" == *:* || \"$sandbox_group\" == *:* ]]; then",
      "  echo 'Error: host username or group contains a colon; cannot create a safe passwd/group entry.' >&2",
      "  exit 1",
      "fi",
      "exec {sandbox_passwd_fd}< <(printf '%s:x:%s:%s:Sandbox User:%s:%s\\n' \"$sandbox_user\" \"$sandbox_uid\" \"$sandbox_gid\" " + shellQuote(p.home) + " " + shellQuote(loginShell) + ")",
      "exec {sandbox_group_fd}< <(printf '%s:x:%s:\\n' \"$sandbox_group\" \"$sandbox_gid\")",
      "exec {sandbox_hosts_fd}< <(printf '127.0.0.1 localhost\\n::1 localhost\\n')",
      "bwrap_args+=(--perms 0644 --ro-bind-data \"$sandbox_passwd_fd\" /etc/passwd)",
      "bwrap_args+=(--perms 0644 --ro-bind-data \"$sandbox_group_fd\" /etc/group)",
      "bwrap_args+=(--perms 0644 --ro-bind-data \"$sandbox_hosts_fd\" /etc/hosts)",
      ""
    );
  }
  lines.push(
    "",
    p.privateIdentity
      ? "# Expose limited system settings, but NOT the host's passwd/group/hosts files."
      : "# Expose limited host system settings, including read-only passwd/group/hosts.",
    "for path in " +
      (p.privateIdentity ? "" : "/etc/passwd /etc/group /etc/hosts ") +
      "/etc/hostname /etc/resolv.conf /etc/nsswitch.conf /etc/host.conf /etc/gai.conf /etc/localtime /etc/ld.so.cache /etc/ld.so.conf; do",
    "  [[ ! -e \"$path\" ]] || bwrap_args+=(--ro-bind \"$path\" \"$path\")",
    "done",
    "for path in /etc/ssl /etc/ca-certificates /etc/pki /etc/ld.so.conf.d /etc/java-config-2; do",
    "  [[ ! -d \"$path\" ]] || bwrap_args+=(--ro-bind \"$path\" \"$path\")",
    "done",
    "",
    "expand_host_path() {",
    "  local path=\"$1\"",
    "  case \"$path\" in",
    "    '~') printf '%s' \"$HOME\" ;;",
    "    '~/'*) printf '%s/%s' \"$HOME\" \"@@{path:2}\" ;;",
    "    '$HOME') printf '%s' \"$HOME\" ;;",
    "    '$HOME/'*) printf '%s/%s' \"$HOME\" \"@@{path:6}\" ;;",
    "    '@@{HOME}') printf '%s' \"$HOME\" ;;",
    "    '@@{HOME}/'*) printf '%s/%s' \"$HOME\" \"@@{path:8}\" ;;",
    "    /*) printf '%s' \"$path\" ;;",
    "    *) echo \"Invalid host path: $path\" >&2; return 1 ;;",
    "  esac",
    "}",
    "add_mount() {",
    "  local source target access optional",
    "  source=\"$(expand_host_path \"$1\")\"; target=\"$2\"; access=\"$3\"; optional=\"$4\"",
    "  if [[ ! -e \"$source\" && ! -L \"$source\" ]]; then",
    "    if [[ \"$optional\" == 1 ]]; then",
    "      printf 'Skipping optional missing path: %s\\n' \"$source\" >&2",
    "      return 0",
    "    fi",
    "    printf 'Error: required host path does not exist: %s\\n' \"$source\" >&2",
    "    exit 1",
    "  fi",
    "  if [[ \"$access\" == rw ]]; then",
    "    bwrap_args+=(--bind \"$source\" \"$target\")",
    "  else",
    "    bwrap_args+=(--ro-bind \"$source\" \"$target\")",
    "  fi",
    "}",
    "",
    "# Prepare each sandbox directory once, before applying user mounts."
  );
  for (const dir of new Set(["/workspace", ...(p.launchMode === "mcp" || p.cudaToolkit || p.dotnetSdk ? ["/opt"] : []), ...(p.home.startsWith("/home/") || p.home === "/home" ? ["/home"] : []), p.home, p.workdir])) {
    lines.push("bwrap_args+=(--dir " + shellQuote(dir) + ")");
  }
  lines.push(
    "",
    "# Your mounts, ordered parent-first so child overrides work correctly."
  );
  for (const m of p.mounts) {
    if (m.access === "mask") lines.push("bwrap_args+=(--tmpfs " + shellQuote(m.target) + ") # empty temporary directory");
    else lines.push("add_mount " + shellQuote(m.source) + " " + shellQuote(m.target) + " " + shellQuote(m.access) + " " + (m.optional ? "1" : "0"));
  }
  if (p.launchMode === "mcp") {
    lines.push(
      "",
      "# Mount the existing Gentoo Shell MCP server read-only.",
      "# This is separate from /workspace, which contains your project files.",
      "mcp_server_dir=\"$(expand_host_path " + shellQuote(p.mcpHostDir) + ")\"",
      "if [[ ! -f \"$mcp_server_dir/server.py\" || ! -x \"$mcp_server_dir/.venv/bin/python\" ]]; then",
      "  echo \"Error: MCP server.py or .venv/bin/python is missing in $mcp_server_dir\" >&2",
      "  echo 'Install the existing Gentoo Shell MCP server and venv first.' >&2",
      "  exit 1",
      "fi",
      "bwrap_args+=(--ro-bind \"$mcp_server_dir\" /opt/mcp)"
    );
  }
  lines.push("");
  if (p.gpu === "dri" || p.gpu === "nvidia") {
    lines.push(
      "# Direct Rendering Infrastructure nodes (actual host GPU devices).",
      "if [[ -d /dev/dri ]]; then bwrap_args+=(--dev-bind /dev/dri /dev/dri); fi"
    );
  }
  // Share discovery metadata once, even when GPU and USB/HID are combined.
  const sysfsPaths = new Set();
  if (p.gpu !== "none") {
    for (const path of ["/sys/module", "/sys/bus/pci", "/sys/class/drm", "/sys/devices", "/sys/dev/char"]) sysfsPaths.add(path);
  }
  if (p.usb || p.hidraw) {
    for (const path of ["/sys/bus/usb", "/sys/devices", "/sys/dev/char"]) sysfsPaths.add(path);
  }
  if (p.hidraw) {
    for (const path of ["/sys/bus/hid", "/sys/class/hidraw"]) sysfsPaths.add(path);
  }
  if (sysfsPaths.size) {
    lines.push(
      "# Share selected read-only sysfs discovery metadata, not all of /sys.",
      "bwrap_args+=(--dir /sys)",
      "for path in " + [...sysfsPaths].join(" ") + "; do",
      "  [[ ! -d \"$path\" ]] || bwrap_args+=(--ro-bind \"$path\" \"$path\")",
      "done"
    );
  }
  if ((p.usb || p.hidraw) && p.usbId) {
    lines.push(
      "# Match USB vendor/product IDs using host sysfs before entering the sandbox.",
      "usb_filter=" + shellQuote(p.usbId),
      "usb_matches() {",
      "  local vendor product",
      "  [[ -r \"$1/idVendor\" && -r \"$1/idProduct\" ]] || return 1",
      "  read -r vendor < \"$1/idVendor\" || return 1",
      "  read -r product < \"$1/idProduct\" || return 1",
      "  [[ \"@@{vendor,,}:@@{product,,}\" == \"$usb_filter\" ]]",
      "}"
    );
  }
  if (p.usb && !p.usbId) {
    lines.push(
      "# All raw USB devices; the host bus directory includes later hotplug nodes.",
      "if [[ -d /dev/bus/usb ]]; then",
      "  bwrap_args+=(--dev-bind-try /dev/bus/usb /dev/bus/usb)",
      "else",
      "  echo 'Warning: /dev/bus/usb not found on host.' >&2",
      "fi"
    );
  }
  if (p.usb && p.usbId) {
    lines.push(
      "# Filtered USB: bind matching character devices only, not their bus directory.",
      "usb_count=0",
      "for device in /sys/bus/usb/devices/*; do",
      "  usb_matches \"$device\" || continue",
      "  [[ -r \"$device/busnum\" && -r \"$device/devnum\" ]] || continue",
      "  read -r bus < \"$device/busnum\" || continue",
      "  read -r number < \"$device/devnum\" || continue",
      "  [[ \"$bus\" =~ ^[0-9]{1,3}$ && \"$number\" =~ ^[0-9]{1,3}$ ]] || continue",
      "  printf -v node '/dev/bus/usb/%03d/%03d' \"$((10#$bus))\" \"$((10#$number))\"",
      "  [[ -c \"$node\" ]] || continue",
      "  bwrap_args+=(--dev-bind-try \"$node\" \"$node\")",
      "  usb_count=$((usb_count + 1))",
      "done",
      "(( usb_count > 0 )) || echo \"Warning: no raw USB nodes matching $usb_filter found on host.\" >&2"
    );
  }
  if (p.hidraw) {
    lines.push(
      "# Raw HID nodes are discovered on every launch, not in the browser.",
      "hid_count=0",
      "for node in /dev/hidraw[0-9]*; do",
      "  [[ -c \"$node\" && \"$node\" =~ ^/dev/hidraw[0-9]+$ ]] || continue",
      ...(p.usbId ? [
        "  device=\"$(readlink -f -- \"/sys/class/hidraw/@@{node##*/}/device\")\" || continue",
        "  # Walk up from the HID interface to its USB-device ancestor.",
        "  matched=false",
        "  while [[ \"$device\" == /sys/devices/* ]]; do",
        "    if usb_matches \"$device\"; then matched=true; break; fi",
        "    # Stop at the first USB device; never match an upstream USB hub.",
        "    [[ ! -r \"$device/idVendor\" || ! -r \"$device/idProduct\" ]] || break",
        "    device=\"@@{device%/*}\"",
        "  done",
        "  [[ \"$matched\" == true ]] || continue"
      ] : []),
      "  bwrap_args+=(--dev-bind-try \"$node\" \"$node\")",
      "  hid_count=$((hid_count + 1))",
      "done",
      "(( hid_count > 0 )) || echo 'Warning: no requested hidraw nodes found on host.' >&2"
    );
  }
  if (p.gpu === "nvidia") {
    lines.push(
      "# Include all detected NVIDIA device nodes for the installed driver.",
      "for node in /dev/nvidia[0-9]* /dev/nvidiactl /dev/nvidia-uvm /dev/nvidia-uvm-tools /dev/nvidia-modeset; do",
      "  [[ ! -e \"$node\" ]] || bwrap_args+=(--dev-bind \"$node\" \"$node\")",
      "done",
      "if [[ -d /dev/nvidia-caps ]]; then bwrap_args+=(--dev-bind /dev/nvidia-caps /dev/nvidia-caps); fi",
      "[[ -e /dev/nvidiactl ]] || echo 'Warning: NVIDIA GPU devices not found on host.' >&2"
    );
  }
  if (p.cudaToolkit) {
    lines.push(
      "# Expose one CUDA toolkit, preferring the unversioned host installation.",
      "cuda_root=''",
      "cuda_real=''",
      "for candidate in /opt/cuda /usr/local/cuda /opt/cuda-* /usr/local/cuda-*; do",
      "  if [[ -x \"$candidate/bin/nvcc\" ]]; then",
      "    cuda_root=\"$candidate\"",
      "    cuda_real=\"$(readlink -e -- \"$candidate\")\"",
      "    break",
      "  fi",
      "done",
      "if [[ -n \"$cuda_root\" ]]; then",
      "  # Mount the resolved target only once; do not duplicate versioned installs.",
      "  bwrap_args+=(--ro-bind \"$cuda_real\" \"$cuda_real\")",
      "  if [[ \"$cuda_root\" != \"$cuda_real\" ]]; then",
      "    case \"$cuda_root\" in",
      "      /usr/*)",
      p.runtime === "selected"
        ? "        bwrap_args+=(--symlink \"$cuda_real\" \"$cuda_root\")"
        : "        # /usr is already mounted read-only, including this host symlink.",
      "        ;;",
      "      *) bwrap_args+=(--symlink \"$cuda_real\" \"$cuda_root\") ;;",
      "    esac",
      "  fi",
      "else",
      "  echo 'Warning: no executable nvcc found under /opt/cuda* or /usr/local/cuda*.' >&2",
      "fi"
    );
  }
  if (p.dotnetSdk) {
    lines.push(
      "# Expose only the Gentoo .NET 10 SDK, never the whole host /opt.",
      "dotnet_root='/opt/dotnet-sdk-bin-10.0'",
      "if [[ ! -d \"$dotnet_root\" || ! -x \"$dotnet_root/dotnet\" ]]; then",
      "  echo 'Error: Gentoo .NET 10 SDK not found at /opt/dotnet-sdk-bin-10.0; install dev-dotnet/dotnet-sdk-bin:10.0 or disable .NET SDK access.' >&2",
      "  exit 1",
      "fi",
      "bwrap_args+=(--ro-bind \"$dotnet_root\" \"$dotnet_root\")"
    );
  }
  if (p.x11) {
    lines.push(
      "# X11/XWayland: select one local filesystem socket and its authentication file.",
      "# Host values are read before --clearenv; no browser-side credentials or xhost changes.",
      "if [[ \"@@{DISPLAY:-}\" =~ ^(:|unix:|unix/:)([0-9]+)(\\.[0-9]+)?$ ]]; then",
      "  sandbox_x11_socket=\"/tmp/.X11-unix/X@@{BASH_REMATCH[2]}\"",
      "  host_x11_socket=\"$sandbox_x11_socket\"",
      "  if [[ -S \"$host_x11_socket\" ]]; then",
      "    bwrap_args+=(--dir /tmp/.X11-unix --ro-bind \"$host_x11_socket\" \"$sandbox_x11_socket\")",
      "    bwrap_args+=(--setenv DISPLAY \"$DISPLAY\")",
      "    host_xauthority=\"@@{XAUTHORITY:-$HOME/.Xauthority}\"",
      "    if [[ \"$host_xauthority\" != /* ]]; then host_xauthority=\"$PWD/$host_xauthority\"; fi",
      "    if [[ -f \"$host_xauthority\" && -r \"$host_xauthority\" ]]; then",
      "      bwrap_args+=(--ro-bind \"$host_xauthority\" /tmp/.bwrap-xauthority)",
      "      bwrap_args+=(--setenv XAUTHORITY /tmp/.bwrap-xauthority)",
      "    else",
      "      echo 'Warning: X11 authentication file missing or unreadable; X11 may reject the connection.' >&2",
      ...(!p.clearenv ? ["      bwrap_args+=(--unsetenv XAUTHORITY)"] : []),
      "    fi",
      "  else",
      "    echo 'Warning: selected local X11 socket not found; X11 unavailable.' >&2",
      ...(!p.clearenv ? ["    bwrap_args+=(--unsetenv DISPLAY --unsetenv XAUTHORITY)"] : []),
      "  fi",
      "else",
      "  echo 'Warning: DISPLAY is missing or not a supported local X11 display; launch from the desktop session (e.g. DISPLAY=:0).' >&2",
      ...(!p.clearenv ? ["  bwrap_args+=(--unsetenv DISPLAY --unsetenv XAUTHORITY)"] : []),
      "fi",
    );
  }
  const nativeAudio = p.audio === "pipewire" || p.audio === "both";
  const pulseAudio = p.audio === "pulse" || p.audio === "both";
  if (p.wayland || nativeAudio || pulseAudio) {
    lines.push(
      "# Share only selected session sockets, never the whole host runtime directory.",
      "uid=\"$(id -u)\"",
      "host_runtime_dir=\"@@{XDG_RUNTIME_DIR:-/run/user/$uid}\"",
      "session_args=()"
    );
    if (p.wayland) {
      lines.push(
      "host_wayland_socket=''",
      "if [[ -n \"@@{WAYLAND_DISPLAY:-}\" ]]; then",
      "  if [[ \"$WAYLAND_DISPLAY\" == /* ]]; then",
      "    host_wayland_socket=\"$WAYLAND_DISPLAY\"",
      "  else",
      "    host_wayland_socket=\"$host_runtime_dir/$WAYLAND_DISPLAY\"",
      "  fi",
      "else",
      "  # When the wrapper lacks WAYLAND_DISPLAY, use exactly one detected socket.",
      "  for candidate in \"$host_runtime_dir\"/wayland-*; do",
      "    [[ -S \"$candidate\" ]] || continue",
      "    if [[ -n \"$host_wayland_socket\" ]]; then",
      "      host_wayland_socket=''",
      "      break",
      "    fi",
      "    host_wayland_socket=\"$candidate\"",
      "  done",
      "fi",
        "if [[ -n \"$host_wayland_socket\" && -S \"$host_wayland_socket\" ]]; then",
        "  session_args+=(--bind \"$host_wayland_socket\" \"/run/user/$uid/wayland-0\")",
        "  session_args+=(--setenv WAYLAND_DISPLAY wayland-0 --setenv XDG_SESSION_TYPE wayland)",
        "else",
        "  echo 'Warning: no unambiguous Wayland session socket found; GPU compute still works.' >&2",
        "fi"
      );
    }
    if (nativeAudio) {
      lines.push(
        "# Native PipeWire: expose only the default local socket.",
        "host_pipewire_socket=\"@@{PIPEWIRE_RUNTIME_DIR:-$host_runtime_dir}/pipewire-0\"",
        "if [[ -S \"$host_pipewire_socket\" ]]; then",
        "  session_args+=(--ro-bind \"$host_pipewire_socket\" \"/run/user/$uid/pipewire-0\")",
        ...(!p.clearenv ? ["  session_args+=(--unsetenv PIPEWIRE_RUNTIME_DIR --unsetenv PIPEWIRE_REMOTE)"] : []),
        "else",
        "  echo 'Warning: native PipeWire socket not found; native audio unavailable.' >&2",
        "fi"
      );
    }
    if (pulseAudio) {
      lines.push(
        "# PulseAudio protocol (including PipeWire's pipewire-pulse service).",
        "host_pulse_socket=\"$host_runtime_dir/pulse/native\"",
        "if [[ -S \"$host_pulse_socket\" ]]; then",
        "  session_args+=(--perms 0700 --dir \"/run/user/$uid/pulse\")",
        "  session_args+=(--ro-bind \"$host_pulse_socket\" \"/run/user/$uid/pulse/native\")",
        "  session_args+=(--setenv PULSE_SERVER \"unix:/run/user/$uid/pulse/native\")",
        "else",
        "  echo 'Warning: PulseAudio-compatible socket not found; PulseAudio audio unavailable.' >&2",
        "fi"
      );
    }
    lines.push(
      "if (( @@{#session_args[@]} )); then",
      "  bwrap_args+=(--tmpfs /run --dir /run/user --perms 0700 --dir \"/run/user/$uid\")",
      "  bwrap_args+=(--setenv XDG_RUNTIME_DIR \"/run/user/$uid\")",
      "  bwrap_args+=(\"@@{session_args[@]}\")",
      "fi"
    );
  }
  lines.push(
    "",
    "# Sandbox environment, working directory, and startup command.",
    "# --clearenv is applied before any --setenv entries in this script.",
    "bwrap_args+=(--setenv HOME " + shellQuote(p.home) + ")",
    "bwrap_args+=(--setenv LANG 'C.UTF-8')",
    "bwrap_args+=(--setenv TERM \"@@{TERM:-xterm-256color}\")",
    "sandbox_path='/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin'"
  );
  if (p.cudaToolkit) {
    lines.push(
      "if [[ -n \"$cuda_root\" ]]; then",
      "  sandbox_path=\"$cuda_root/bin:$sandbox_path\"",
      "  bwrap_args+=(--setenv CUDA_HOME \"$cuda_root\" --setenv CUDA_PATH \"$cuda_root\" --setenv CUDACXX \"$cuda_root/bin/nvcc\")",
      "  cuda_libs=''",
      "  for subdir in lib64 targets/x86_64-linux/lib lib; do",
      "    if [[ -d \"$cuda_root/$subdir\" ]]; then",
      "      cuda_libs=\"@@{cuda_libs:+$cuda_libs:}$cuda_root/$subdir\"",
      "    fi",
      "  done",
      "  [[ -z \"$cuda_libs\" ]] || bwrap_args+=(--setenv LD_LIBRARY_PATH \"$cuda_libs\")",
      "fi"
    );
  }
  if (p.dotnetSdk) {
    lines.push(
      "sandbox_path=\"$dotnet_root:$sandbox_path\"",
      "bwrap_args+=(--setenv DOTNET_ROOT \"$dotnet_root\" --setenv DOTNET_ROOT_X64 \"$dotnet_root\")"
    );
  }
  lines.push("bwrap_args+=(--setenv PATH \"$sandbox_path\")");
  for (const e of p.env) lines.push("bwrap_args+=(--setenv " + shellQuote(e.name) + " " + shellQuote(e.value) + ")");
  lines.push(
    "bwrap_args+=(--chdir " + shellQuote(p.workdir) + ")",
    "",
    "# Command to execute after setting up the sandbox."
  );
  const shellCommand = p.shell === "bash"
    ? (p.runtime === "selected" ? "/usr/bin/bash --noprofile --norc -i" : "/bin/bash --noprofile --norc -i")
    : (p.runtime === "selected" ? "/usr/bin/sh -i" : "/bin/sh -i");
  if (p.launchMode === "mcp") {
    const testShell = p.runtime === "selected" ? "/usr/bin/bash" : "/bin/bash";
    const testScript = 'test -r /opt/mcp/server.py; (cd /opt/mcp && /opt/mcp/.venv/bin/python -c \'import server; print("PASS: MCP server imports")\'); echo "PASS: sandbox working directory: $PWD (HOME=$HOME)"';
    lines.push(
      "# No arguments starts the MCP server over stdio, as the existing bridge expects.",
      "case \"@@{1:-}\" in",
      "  '') cmd=(/opt/mcp/.venv/bin/python /opt/mcp/server.py) ;;",
      "  --shell) cmd=(" + shellCommand + ") ;;",
      "  --test) cmd=(" + testShell + " -ec " + shellQuote(testScript) + ") ;;",
      "  --help|-h) echo 'Usage: start-isolated.sh [--shell|--test|COMMAND [ARGS...]]'; exit 0 ;;",
      "  *) cmd=(\"$@\") ;;",
      "esac"
    );
  } else {
    lines.push(
      "# General-purpose shell mode; pass a command to run it instead of a shell.",
      "if (( $# )); then",
      "  cmd=(\"$@\")",
      "else",
      "  cmd=(" + shellCommand + ")",
      "fi"
    );
  }
  lines.push(
    "exec bwrap \"@@{bwrap_args[@]}\" -- \"@@{cmd[@]}\"",
    ""
  );
  const script = lines.join("\n").replaceAll("@@{", "\${");
  const metadata = PROFILE_MARKER + encodeURIComponent(JSON.stringify(embeddedProfile(p)));
  return {script: script.replace("\n# Profile: ", () => "\n" + metadata + "\n# Profile: "), warnings};
}


/* Shell import is a data parser, never a shell interpreter. Only the generator's
 * literal single-quoted syntax is decoded; no substitutions are evaluated. */
const PROFILE_MARKER = "# gpages-profile-v1: ";
const GENERATED_HEADER = "# Generated by the gpages Bubblewrap Launcher Generator.";
const QUOTED_WORD = String.raw`'(?:[^'\r\n]|'\\'')*'`;
const Q = "(" + QUOTED_WORD + ")";
const unquote = word => word.slice(1, -1).replaceAll("'\\''", "'");
const matchLine = (prefix, suffix = "") => new RegExp("^" + prefix + Q + suffix + "$");

function cleanScript(text) {
  return text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
}
function comparableScript(text) {
  return cleanScript(text).split("\n").filter((line, i) =>
    !(i < 6 && (line.startsWith("# Generator revision: ") || line.startsWith(PROFILE_MARKER)))
  ).join("\n");
}
function embeddedProfile(p) {
  // Do not carry unknown imported JSON keys into the shell file.
  return Object.fromEntries(Object.keys(BASE).map(key => [key, p[key]]));
}
function checkedEmbeddedProfile(candidate) {
  if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) throw new Error("Invalid embedded profile.");
  for (const [key, initial] of Object.entries(BASE)) {
    if (!Object.hasOwn(candidate, key) ||
        (Array.isArray(initial) ? !Array.isArray(candidate[key]) : typeof candidate[key] !== typeof initial)) {
      throw new Error("Invalid or missing embedded setting: " + key);
    }
  }
  const checked = validateProfile(embeddedProfile(candidate));
  if (checked.errors.length) throw new Error(checked.errors.join(" "));
  return checked.profile;
}

function recoverLegacyProfile(text) {
  const raw = text.split("\n");
  const lines = raw.map(line => line.trim());
  const p = makePreset("empty");
  const exactlyOne = (regex, label) => {
    const matches = lines.map(line => line.match(regex)).filter(Boolean);
    if (matches.length !== 1) throw new Error("Cannot identify one generated " + label + ".");
    return matches[0];
  };
  p.name = exactlyOne(/^# Profile: (.+)$/, "profile name")[1];
  const start = lines.indexOf("bwrap_args=(");
  const end = lines.indexOf(")", start + 1);
  if (start < 0 || end < 0 || !lines.slice(start, end).includes("--proc /proc")) {
    throw new Error("Cannot identify the original Bubblewrap argument block.");
  }
  if (!lines.includes("# Your mounts, ordered parent-first so child overrides work correctly.") ||
      !lines.includes("# Sandbox environment, working directory, and startup command.")) {
    throw new Error("Cannot identify the generated mounts and environment sections.");
  }
  const flags = lines.slice(start + 1, end);
  p.network = !flags.includes("--unshare-net");
  p.pid = flags.includes("--unshare-pid");
  p.ipc = flags.includes("--unshare-ipc");
  p.uts = flags.includes("--unshare-uts");
  p.clearenv = flags.includes("--clearenv") || lines.includes("bwrap_args+=(--clearenv)");
  const oldRuntime = lines.find(line => /^if \[\[ '(?:full|selected)' == 'full' \]\]; then$/.test(line));
  if (oldRuntime) {
    p.runtime = oldRuntime.match(/'(full|selected)'/)[1];
  } else {
    const full = lines.includes("for path in /usr /bin /sbin /lib /lib64 /lib32; do");
    const selected = lines.includes("mount_tool() {");
    if (full === selected) throw new Error("Cannot identify the generated system-tool mode.");
    p.runtime = full ? "full" : "selected";
  }
  if (p.runtime === "selected") {
    const tools = lines.map(line => line.match(matchLine("mount_tool "))).filter(Boolean).map(m => unquote(m[1]));
    const builtIn = new Set(Object.values(TOOL_GROUPS).flat());
    p.tools = tools.filter(tool => builtIn.has(tool));
    p.extraTools = tools.filter(tool => !builtIn.has(tool)).join(" ");
  }
  p.privateIdentity = lines.some(line => line.includes('--ro-bind-data "$sandbox_passwd_fd" /etc/passwd'));
  p.home = unquote(exactlyOne(matchLine("bwrap_args\\+=\\(--setenv HOME ", "\\)"), "HOME setting")[1]);
  p.workdir = unquote(exactlyOne(matchLine("bwrap_args\\+=\\(--chdir ", "\\)"), "working directory")[1]);
  const shell = exactlyOne(/^(?:--shell\) )?cmd=\(\/(?:usr\/)?bin\/(bash --noprofile --norc -i|sh -i)\)(?: ;;)?$/, "startup shell")[1];
  p.shell = shell.startsWith("bash") ? "bash" : "sh";
  const mcp = lines.filter(line => line.startsWith("mcp_server_dir="));
  if (mcp.length) {
    p.mcpHostDir = unquote(exactlyOne(matchLine('mcp_server_dir="\\$\\(expand_host_path ', '\\)"'), "MCP server path")[1]);
    if (!lines.some(line => line.includes("cmd=(/opt/mcp/.venv/bin/python /opt/mcp/server.py)"))) {
      throw new Error("The MCP startup command does not match the generated launcher.");
    }
    p.launchMode = "mcp";
  } else if (lines.some(line => line.includes("cmd=(/opt/mcp/.venv/bin/python /opt/mcp/server.py)"))) {
    throw new Error("The MCP host path could not be recovered.");
  }
  const mount = new RegExp("^add_mount " + Q + " " + Q + " " + Q + " ([01])$");
  const mask = matchLine("bwrap_args\\+=\\(--tmpfs ", "\\) # empty temporary directory");
  const env = new RegExp("^bwrap_args\\+=\\(--setenv " + Q + " " + Q + "\\)$");
  p.mounts = [];
  p.env = [];
  for (const line of lines) {
    let m;
    if ((m = line.match(mount))) {
      p.mounts.push({source: unquote(m[1]), target: unquote(m[2]), access: unquote(m[3]), optional: m[4] === "1"});
    } else if ((m = line.match(mask))) {
      p.mounts.push({source: "", target: unquote(m[1]), access: "mask", optional: false});
    } else if ((m = line.match(env))) {
      p.env.push({name: unquote(m[1]), value: unquote(m[2])});
    }
  }
  p.gpu = lines.some(line => line.startsWith("for node in /dev/nvidia[0-9]* ")) ? "nvidia"
    : lines.some(line => line.includes("--dev-bind /dev/dri /dev/dri")) ? "dri" : "none";
  p.cudaToolkit = lines.includes("cuda_root=''");
  p.dotnetSdk = lines.includes("dotnet_root='/opt/dotnet-sdk-bin-10.0'");
  p.wayland = lines.some(line => line.startsWith("host_wayland_socket=") ||
    (!line.startsWith("#") && line.includes("--setenv WAYLAND_DISPLAY ")));
  p.x11 = lines.some(line => line.startsWith("sandbox_x11_socket="));
  const pipe = lines.some(line => line.startsWith("host_pipewire_socket="));
  const pulse = lines.some(line => line.startsWith("host_pulse_socket="));
  p.audio = pipe && pulse ? "both" : pipe ? "pipewire" : pulse ? "pulse" : "none";
  p.usb = lines.includes("usb_count=0") || lines.includes("bwrap_args+=(--dev-bind-try /dev/bus/usb /dev/bus/usb)");
  p.hidraw = lines.includes("hid_count=0");
  if (lines.some(line => line.startsWith("usb_filter="))) {
    p.usbId = unquote(exactlyOne(matchLine("usb_filter="), "USB vendor/product filter")[1]);
  }
  const checked = validateProfile(p);
  if (checked.errors.length) throw new Error("Recovered settings are not valid in this version: " + checked.errors.join(" "));
  return checked.profile;
}

export function importLauncher(input) {
  if (typeof input !== "string" || !input.length || input.length > 1048576 || input.includes("\0")) {
    throw new Error("Expected a text shell launcher of at most 1 MiB.");
  }
  const text = cleanScript(input);
  const lines = text.split("\n");
  if (lines[0] !== "#!/usr/bin/env bash" || lines[1] !== GENERATED_HEADER) {
    throw new Error("This is not a recognized gpages-generated launcher. Arbitrary Bash scripts cannot be safely converted.");
  }
  const metadata = lines.filter(line => line.startsWith(PROFILE_MARKER));
  let metadataIssue = "";
  if (metadata.length === 1 && lines.indexOf(metadata[0]) < 6) {
    try {
      const profile = checkedEmbeddedProfile(JSON.parse(decodeURIComponent(metadata[0].slice(PROFILE_MARKER.length))));
      if (comparableScript(buildLauncher(profile).script) === comparableScript(text)) {
        return {profile, source: "embedded", requiresReview: false, warnings: []};
      }
      metadataIssue = "Embedded settings do not match the script body; settings were recovered from the actual launcher instead.";
    } catch {
      metadataIssue = "Embedded settings could not be read; settings were recovered from the actual launcher instead.";
    }
  } else if (metadata.length) {
    metadataIssue = "Ambiguous embedded settings were ignored; settings were recovered from the actual launcher instead.";
  }
  const profile = recoverLegacyProfile(text);
  const regenerated = comparableScript(buildLauncher(profile).script);
  const original = comparableScript(text);
  const changed = original !== regenerated;
  const warnings = [
    ...(metadataIssue ? [metadataIssue] : []),
    "Only settings represented in the shell script can be recovered; inactive editor-only choices use defaults."
  ];
  if (changed) {
    const a = original.split("\n"), b = regenerated.split("\n");
    let first = 0;
    while (first < a.length && first < b.length && a[first] === b[first]) first++;
    warnings.push("The original launcher differs from the regenerated script (first difference near body line " + (first + 1) + "). Older generator behavior and custom Bash commands, flags or mounts not represented by the editor may be changed or omitted. Keep your original and review the new script before replacing it.");
  }
  return {profile, source: "legacy", requiresReview: changed || Boolean(metadataIssue), warnings};
}
