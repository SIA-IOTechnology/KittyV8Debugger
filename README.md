# KittyV8 Debugger

**Memory mapped. Primitives proven. Chrome on a leash.**

KittyV8 is the browser research workbench UI extension for [KittySploit](https://github.com/SIA-IOTechnology/Kittysploit-framework). Attach to Chromium with **Frida**, walk the memory map, hunt patterns, sketch exploit primitives, and drive pages through **Chrome DevTools Protocol (CDP)**—all in one dense web UI.

<p align="center">
  <img src="docs/screenshots/1-inspect.png" alt="KittyV8 Inspect view: memory map, heap range selection, and live hex dump with Analyze V8 actions" width="100%">
</p>

Real UI (synthetic demo attach). Memory map, inspector, and V8-oriented actions on a live Chromium target.

## Why it matters

- **Live process, live map.** Refresh browser processes, attach in one click, snapshot memory ranges, and read regions without leaving the UI.
- **Workbench for long sessions.** Pattern search, hex editing, snapshots, and history—built for sustained V8 work, not one-off peeks.
- **V8-oriented helpers.** Layouts, tags, and engine-facing tooling when you are deep inside the target.
- **Primitive workflow.** Filter candidate regions (writable, executable), iterate proofs, and keep context in one place.
- **Two paths to the same browser.** Frida for in-process memory; CDP for tabs, DOM, and script execution when remote debugging is enough—or both in one session.
- **Research that sticks.** Bookmarks, notes, tracing timelines, and an event log so yesterday’s breakpoint is still there this morning.

## At a glance

### Frida: attach and inspect

Open the UI, click **Refresh**, pick a Chromium/Chrome/Brave/Edge process, then **Attach**. **Inspect** shows the memory map; select a range to read bytes, follow pointers, or search patterns.

### Modules and symbols

After attach, **Modules** lists every library mapped into the target—filter by name or base, pick one, and load exports or debug symbols. Jump from a symbol straight into **Inspect**, search functions across the whole process, or resolve ASLR offsets without a separate script.

<p align="center">
  <img src="docs/screenshots/6-modules.png" alt="KittyV8 Modules tab: mapped libraries, libv8.so selected, V8-related symbols, and ASLR resolution" width="100%">
</p>

### Workbench, lab, and tracing

**Workbench** is for sustained memory work: advanced search across large regions, snapshots, and a hex-oriented editor with **History** for recent operations.

<p align="center">
  <img src="docs/screenshots/5-workbench.png" alt="KittyV8 Workbench: pattern search hits across heap and module ranges" width="100%">
</p>

**Frida Lab** runs interactive agent scripts beside a console—handy for one-off hooks and experiments. **Tracing** records agent-side events on a timeline when you need to see what fired and when.

### V8 object view

Point the inspector at a heap address and open **V8** (or **Analyze V8** on Inspect). Slot layout, Smis, and compressed pointers decode in place so you can follow objects without leaving the workbench.

<p align="center">
  <img src="docs/screenshots/2-v8.png" alt="KittyV8 V8 tab: compressed pointer slots, map, properties, and followable heap references" width="100%">
</p>

### Primitives

**Primitive** narrows memory to promising candidates, applies filters, and walks proof steps so you can validate ideas before they leave the browser.

<p align="center">
  <img src="docs/screenshots/3-primitive.png" alt="KittyV8 Primitive Studio: marker scan, scored candidates, proof timeline, and exploit notebook" width="100%">
</p>

### CDP: launch Chrome or use an existing debugger port

**Launch Chrome (CDP)** starts Chromium with remote debugging, native-syntax JS flags, and permissive origins (optional temp profile and custom binary path). Or start your own browser:

```bash
chromium --remote-debugging-port=9222 \
  --js-flags=--allow-natives-syntax \
  --remote-allow-origins=*
```

**Page CDP** selects a target tab, captures the page, inspects the DOM, and runs JavaScript through the protocol—without juggling a separate DevTools window.

<p align="center">
  <img src="docs/screenshots/4-page-cdp.png" alt="KittyV8 Page CDP: list tabs, run JavaScript in page context, and read structured CDP results" width="100%">
</p>

Frida and CDP are powerful. Use them only on browsers and machines you own or have written permission to test.

## Install via KittySploit

KittyV8 is **not a standalone app**. Install it from the [KittySploit](https://github.com/SIA-IOTechnology/Kittysploit-framework) marketplace as a **UI extension**—the same console where you run modules and manage workspaces.

**1. Install [KittySploit](https://github.com/SIA-IOTechnology/Kittysploit-framework)** (if you do not have it yet):

```bash
git clone https://github.com/SIA-IOTechnology/Kittysploit-framework.git
cd Kittysploit-framework
./install/install.sh
python3 kittyconsole.py
```

**2. Install KittyV8 from the framework shell:**

```bash
kittysploit> market install kittyv8
```

That drops the extension under `extensions/kittyv8/latest/` and creates **`launch_kittyv8.py`** at the framework root (generated file).

**3. Start the workbench** (from the KittySploit root):

```bash
python3 launch_kittyv8.py
```

Or from this repo during development:

```bash
kittysploit> market install /path/to/KittyV8Debugger
```

```bash
python3 src/main.py
```

**4. Open the UI**

Browse to **`http://127.0.0.1:8080`** (default HTTP port). Real-time Frida and CDP actions use the WebSocket port (**`8081`** by default).

Requires KittySploit **≥ 1.0.1** (`kittysploit_min` in `extension.toml`). Python needs **`frida`** and **`websockets`** (allowed imports for this extension). **Frida** must be installed on the host when attaching to local processes. For CDP, a Chromium/Chrome-family binary (or a path set in the UI) is required.

If the framework root is not auto-detected, set `KITTYSPLOIT_HOME` to your install directory.

| Option | Default | Description |
|--------|---------|-------------|
| `KITTYV8_HTTP_PORT` | `8080` | HTTP server (static UI) |
| `KITTYV8_WS_PORT` | `8081` | WebSocket (Frida / CDP actions) |

## In the UI

- **Inspect** — memory map, read/write, pattern search
- **Workbench** — hex editor, snapshots, search history
- **V8** — V8 engine-oriented helpers
- **Primitive** — candidate filtering and proof workflow
- **Modules** — loaded modules and symbols
- **Frida Lab** — script editor and agent console
- **Tracing** — agent event timeline
- **Research** — bookmarks and notes
- **Page CDP** — tab control via CDP (capture, DOM, JS)
- **Logs** — extension and agent log stream
- **Launch Chrome (CDP)** — detached browser with debugging flags (top bar)

Command palette: **Ctrl+K** from the header.

## Development

Entry point: `src/main.py` (delegates to the framework’s `interfaces/kittyv8/core.py` when present, otherwise bundled `src/core.py`).

| Path | Role |
|------|------|
| `extension.toml` | Marketplace metadata and permissions |
| `src/core.py` | HTTP/WebSocket server, Frida agents, Chrome launcher |
| `src/cdp_bridge.py` | Chrome DevTools Protocol helpers |
| `src/static/` | Web UI (HTML, CSS, JS) |

**README screenshots.** With the server running, `docs/screenshots/capture.sh` regenerates PNGs using `?readme_demo=<tab>` (`inspect`, `v8`, `primitive`, `page`, `workbench`, `modules`). Data is synthetic and only loads when that query param is present.

Extension permissions (in `extension.toml`): network access, imports for `frida` / `websockets` / `asyncio`, standard sandbox.

MIT License—see [LICENSE](LICENSE).