import asyncio
import importlib.util
import json
import os
import re
import shutil
import subprocess
import tempfile
import threading
import time
import traceback
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import websockets

try:
    import frida
except ImportError:
    frida = None


HTTP_PORT = int(os.environ.get("KITTYV8_HTTP_PORT", "8080"))
WS_PORT = int(os.environ.get("KITTYV8_WS_PORT", "8081"))
MAX_READ_SIZE = 0x10000
MAX_SEARCH_SIZE = 0x400000

session = None
agent_script = None
lab_script = None
trace_script = None
attached_pid = None
script_lock = threading.RLock()
trace_events = []
httpd_instance = None

HEX_ADDRESS_RE = re.compile(r"^0x[0-9a-fA-F]+$")


def _find_chromium_executable(explicit: str) -> str:
    explicit = (explicit or "").strip()
    if explicit:
        candidate = Path(explicit).expanduser()
        if candidate.is_file() and os.access(str(candidate), os.X_OK):
            return str(candidate.resolve())
        raise ValueError(f"Binary not found or not executable: {explicit}")
    for name in (
        "chromium",
        "chromium-browser",
        "google-chrome-stable",
        "google-chrome",
        "brave-browser",
        "microsoft-edge-stable",
    ):
        found = shutil.which(name)
        if found:
            return found
    raise ValueError(
        "No Chromium/Chrome in PATH (tried chromium, google-chrome, brave, …). "
        "Install one or set the full path in the UI."
    )


def _kittyv8_launch_chrome_devtools(binary: str, port: int, temp_profile: bool, user_data_dir=None) -> dict:
    exe = _find_chromium_executable(binary)
    port_i = int(port)
    if port_i < 1024 or port_i > 65535:
        raise ValueError("port must be between 1024 and 65535")

    args = [
        exe,
        "--no-sandbox",
        f"--remote-debugging-port={port_i}",
        "--js-flags=--allow-natives-syntax",
        "--remote-allow-origins=*",
    ]
    profile_used = ""
    uds = (user_data_dir or "").strip()
    if uds:
        ud = Path(uds).expanduser().resolve()
        ud.mkdir(parents=True, exist_ok=True)
        args.extend(["--user-data-dir", str(ud)])
        profile_used = str(ud)
    elif temp_profile:
        td = tempfile.mkdtemp(prefix="kittyv8-chrome-")
        args.extend(["--user-data-dir", td])
        profile_used = td

    popen_kw = {
        "stdin": subprocess.DEVNULL,
        "stdout": subprocess.DEVNULL,
        "stderr": subprocess.DEVNULL,
    }
    if os.name == "nt":
        flags = getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
        if flags:
            popen_kw["creationflags"] = flags
    else:
        popen_kw["start_new_session"] = True

    subprocess.Popen(args, **popen_kw)
    return {"binary": exe, "port": port_i, "args": args, "userDataDir": profile_used}


PROCESS_ROLE_LABELS = {
    "browser": "Browser",
    "renderer": "Renderer",
    "gpu-process": "GPU",
    "utility": "Utility",
    "zygote": "Zygote",
    "crashpad-handler": "Crashpad",
    "broker": "Broker",
    "ppapi": "PPAPI",
    "nacl-loader": "NaCl",
}

PROCESS_ROLE_RANK = {
    "renderer": 0,
    "browser": 1,
    "gpu-process": 2,
    "utility": 3,
    "zygote": 4,
    "crashpad-handler": 5,
}


def read_linux_cmdline(pid):
    path = f"/proc/{pid}/cmdline"
    try:
        with open(path, "rb") as handle:
            raw = handle.read()
    except OSError:
        return []

    return [
        item.decode("utf-8", "replace")
        for item in raw.split(b"\0")
        if item
    ]


def read_linux_ppid(pid):
    path = f"/proc/{pid}/stat"
    try:
        with open(path, "r", encoding="utf-8", errors="replace") as handle:
            content = handle.read()
    except OSError:
        return None

    if ") " not in content:
        return None

    fields = content.rsplit(") ", 1)[1].split()
    if len(fields) < 2:
        return None

    try:
        return int(fields[1])
    except ValueError:
        return None


def parse_process_switches(argv):
    switches = {}
    flags = set()
    for arg in argv[1:]:
        if not arg.startswith("--"):
            continue
        key_value = arg[2:].split("=", 1)
        key = key_value[0]
        if len(key_value) == 2:
            switches[key] = key_value[1]
        else:
            flags.add(key)
    return switches, flags


def infer_chromium_role_from_process_name(name: str):
    """When /proc cmdline is unavailable, infer --type from Frida's process name (macOS helpers, etc.)."""
    if not name:
        return None
    n = name.lower()
    if "renderer" in n:
        return "renderer"
    if "gpu-process" in n or "gpu process" in n:
        return "gpu-process"
    if "zygote" in n:
        return "zygote"
    if "crashpad" in n:
        return "crashpad-handler"
    if "utility" in n and "helper" in n:
        return "utility"
    return None


def coerce_chromium_process_role(argv, name):
    """
    Resolve Chromium/Electron child role: prefer --type= from argv, then regex on full cmdline,
    then process name heuristics, else browser.
    """
    switches, flags = parse_process_switches(argv)
    role = (switches.get("type") or "").strip()
    if role:
        return role, switches, flags

    joined = " ".join(argv)
    match = re.search(r"--type(?:=|\s+)([\w-]+)", joined, flags=re.IGNORECASE)
    if match:
        role = match.group(1).lower()
        switches = {**switches, "type": role}
        return role, switches, flags

    inferred = infer_chromium_role_from_process_name(name)
    if inferred:
        switches = {**switches, "type": inferred}
        return inferred, switches, flags

    return "browser", switches, flags


def chromium_process_metadata(pid, name):
    argv = read_linux_cmdline(pid)
    role, switches, flags = coerce_chromium_process_role(argv, name)
    role_label = PROCESS_ROLE_LABELS.get(role, role.replace("-", " ").title())
    detail_parts = []

    if role == "utility":
        utility_name = switches.get("utility-sub-type") or switches.get("service-sandbox-type")
        if utility_name:
            detail_parts.append(utility_name.replace(".", "/"))
    if role == "renderer":
        if "extension-process" in flags:
            detail_parts.append("extension")
        renderer_client_id = switches.get("renderer-client-id")
        if renderer_client_id:
            detail_parts.append(f"client {renderer_client_id}")
    if switches.get("app-id"):
        detail_parts.append(f"app {switches['app-id']}")

    ppid = read_linux_ppid(pid)
    if ppid is not None:
        detail_parts.append(f"ppid {ppid}")

    cmdline = " ".join(argv)
    if len(cmdline) > 320:
        cmdline = f"{cmdline[:317]}..."

    return {
        "pid": pid,
        "name": name,
        "role": role,
        "roleLabel": role_label,
        "isRenderer": role == "renderer",
        "isBrowser": role == "browser",
        "parentPid": ppid,
        "detail": " / ".join(detail_parts),
        "cmdlinePreview": cmdline,
    }


def process_sort_key(process):
    return (
        PROCESS_ROLE_RANK.get(process.get("role"), 20),
        process.get("name", "").lower(),
        process.get("pid", 0),
    )

AGENT_SOURCE = r"""
'use strict';

const READABLE_PROTECTIONS = ['r--', 'rw-', 'r-x', 'rwx'];
const V8_PROFILES = [
    {
        id: 'generic-pointer-compression',
        name: 'Generic V8 pointer compression',
        description: 'Compressed 32-bit tagged fields: map, properties, elements, length/field.',
        fields: [
            { offset: 0, label: 'Map', role: 'map' },
            { offset: 4, label: 'Properties', role: 'properties' },
            { offset: 8, label: 'Elements', role: 'elements' },
            { offset: 12, label: 'Length / in-object field', role: 'length' }
        ]
    },
    {
        id: 'js-array',
        name: 'JSArray-like object',
        description: 'Common JSArray layout under pointer compression.',
        fields: [
            { offset: 0, label: 'Map', role: 'map' },
            { offset: 4, label: 'Properties', role: 'properties' },
            { offset: 8, label: 'Elements', role: 'elements' },
            { offset: 12, label: 'Length', role: 'length' }
        ]
    },
    {
        id: 'js-object',
        name: 'JSObject-like object',
        description: 'Common JSObject header followed by in-object fields.',
        fields: [
            { offset: 0, label: 'Map', role: 'map' },
            { offset: 4, label: 'Properties', role: 'properties' },
            { offset: 8, label: 'Elements', role: 'elements' }
        ]
    },
    {
        id: 'array-buffer',
        name: 'ArrayBuffer / backing-store heuristic',
        description: 'Header plus likely byte length and backing store fields. Offsets are version-sensitive.',
        fields: [
            { offset: 0, label: 'Map', role: 'map' },
            { offset: 4, label: 'Properties', role: 'properties' },
            { offset: 8, label: 'Elements', role: 'elements' },
            { offset: 12, label: 'Byte length / field', role: 'byteLength' },
            { offset: 16, label: 'Backing store low', role: 'backingStoreLow' },
            { offset: 20, label: 'Backing store high / flags', role: 'backingStoreHigh' }
        ]
    },
    {
        id: 'string',
        name: 'String-like object heuristic',
        description: 'Map, properties/elements and length-like tagged field.',
        fields: [
            { offset: 0, label: 'Map', role: 'map' },
            { offset: 4, label: 'Properties', role: 'properties' },
            { offset: 8, label: 'Elements', role: 'elements' },
            { offset: 12, label: 'Length', role: 'length' },
            { offset: 16, label: 'Chars / payload', role: 'payload' }
        ]
    },
    {
        id: 'function',
        name: 'JSFunction-like object heuristic',
        description: 'Common function-like header and code/shared/function context fields.',
        fields: [
            { offset: 0, label: 'Map', role: 'map' },
            { offset: 4, label: 'Properties', role: 'properties' },
            { offset: 8, label: 'Elements', role: 'elements' },
            { offset: 12, label: 'Shared / feedback', role: 'shared' },
            { offset: 16, label: 'Context / code', role: 'context' }
        ]
    }
];

function clampNumber(value, fallback, minimum, maximum) {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) {
        return fallback;
    }
    return Math.max(minimum, Math.min(maximum, Math.floor(parsed)));
}

function toPointer(value) {
    if (typeof value !== 'string' || !/^0x[0-9a-fA-F]+$/.test(value)) {
        throw new Error('Expected a hexadecimal address like 0x7ff...');
    }
    return ptr(value);
}

function hex32(value) {
    return '0x' + (value >>> 0).toString(16).padStart(8, '0');
}

function hexByte(value) {
    return Number(value & 0xffn).toString(16).padStart(2, '0');
}

function pointerToBigInt(pointer) {
    return BigInt(pointer.toString());
}

function formatBigInt(value) {
    if (value < 0n) {
        return '-0x' + (-value).toString(16);
    }
    return '0x' + value.toString(16);
}

function parseBigIntAddress(value) {
    if (typeof value !== 'string' || !/^0x[0-9a-fA-F]+$/.test(value)) {
        throw new Error('Expected a hexadecimal address.');
    }
    return BigInt(value);
}

function inferCageBase(address) {
    return pointerToBigInt(address) & 0xffffffff00000000n;
}

function normalizeCageBase(address, cageBase) {
    if (typeof cageBase === 'string' && /^0x[0-9a-fA-F]+$/.test(cageBase)) {
        return parseBigIntAddress(cageBase) & 0xffffffff00000000n;
    }
    return inferCageBase(address);
}

function bytesToHex(buffer) {
    const view = new Uint8Array(buffer);
    let output = '';
    for (let i = 0; i < view.length; i++) {
        output += view[i].toString(16).padStart(2, '0');
    }
    return output;
}

function bytesToAscii(buffer) {
    const view = new Uint8Array(buffer);
    let output = '';
    for (let i = 0; i < view.length; i++) {
        const byte = view[i];
        output += byte >= 32 && byte <= 126 ? String.fromCharCode(byte) : '.';
    }
    return output;
}

function bytesToLatin1(buffer) {
    const view = new Uint8Array(buffer);
    let output = '';
    const chunkSize = 8192;
    for (let i = 0; i < view.length; i += chunkSize) {
        const chunk = view.subarray(i, Math.min(i + chunkSize, view.length));
        output += String.fromCharCode.apply(null, chunk);
    }
    return output;
}

function pointerDistance(start, end) {
    const left = BigInt(start.toString());
    const right = BigInt(end.toString());
    return right >= left ? Number(right - left) : 0;
}

function basename(path) {
    if (!path) {
        return '';
    }
    const pieces = path.split(/[\\/]/);
    return pieces[pieces.length - 1] || path;
}

function describeRange(range) {
    const file = range.file || null;
    const rangeEnd = range.base.add(range.size);
    return {
        base: range.base.toString(),
        end: rangeEnd.toString(),
        size: range.size,
        protection: range.protection,
        fileName: file ? basename(file.path) : '',
        filePath: file ? file.path : '',
        fileOffset: file && file.offset !== undefined ? String(file.offset) : '',
        tags: classifyRange(range)
    };
}

function classifyRange(range) {
    const file = range.file || null;
    const path = file && file.path ? file.path.toLowerCase() : '';
    const tags = [];

    if (range.protection.indexOf('r') !== -1) {
        tags.push('readable');
    }
    if (range.protection.indexOf('w') !== -1) {
        tags.push('writable');
    }
    if (range.protection.indexOf('x') !== -1) {
        tags.push('executable');
    }
    if (range.protection === 'rwx') {
        tags.push('rwx');
    }
    if (file) {
        tags.push('module');
    } else {
        tags.push('anonymous');
    }
    if (path.indexOf('[stack') !== -1 || path.indexOf('stack') !== -1) {
        tags.push('stack');
    }
    if (!file && range.protection.indexOf('w') !== -1) {
        tags.push('heap');
    }

    return tags;
}

function enumerateRangesForProtection(protection) {
    try {
        return Process.enumerateRanges({ protection: protection, coalesce: true });
    } catch (firstError) {
        try {
            return Process.enumerateRanges(protection);
        } catch (secondError) {
            return [];
        }
    }
}

function enumerateReadableRanges(protections, limit) {
    const wanted = Array.isArray(protections) && protections.length > 0
        ? protections
        : READABLE_PROTECTIONS;
    const maxItems = clampNumber(limit, 4096, 1, 20000);
    const seen = {};
    const ranges = [];

    wanted.forEach(function (protection) {
        enumerateRangesForProtection(protection).forEach(function (range) {
            const key = range.base.toString() + ':' + String(range.size) + ':' + range.protection;
            if (seen[key]) {
                return;
            }
            seen[key] = true;
            ranges.push(describeRange(range));
        });
    });

    ranges.sort(function (left, right) {
        const a = ptr(left.base);
        const b = ptr(right.base);
        return a.compare(b);
    });

    return ranges.slice(0, maxItems);
}

function findContainingRange(address) {
    const pointer = typeof address === 'string' ? toPointer(address) : address;

    for (let i = 0; i < READABLE_PROTECTIONS.length; i++) {
        const ranges = enumerateRangesForProtection(READABLE_PROTECTIONS[i]);
        for (let j = 0; j < ranges.length; j++) {
            const range = ranges[j];
            const start = range.base;
            const end = range.base.add(range.size);
            if (pointer.compare(start) >= 0 && pointer.compare(end) < 0) {
                return describeRange(range);
            }
        }
    }

    return null;
}

function validateMemoryAccess(address, size) {
    const pointer = toPointer(address);
    const readSize = clampNumber(size, 1, 1, 65536);
    const range = findContainingRange(pointer);

    if (range === null) {
        return {
            valid: false,
            address: pointer.toString(),
            size: readSize,
            reason: 'Address is not inside a readable memory range.',
            range: null
        };
    }

    const end = pointer.add(readSize);
    const rangeEnd = ptr(range.end);
    if (end.compare(rangeEnd) > 0) {
        return {
            valid: false,
            address: pointer.toString(),
            size: readSize,
            reason: 'Requested read crosses the selected readable range boundary.',
            range: range,
            maxReadable: pointerDistance(pointer, rangeEnd)
        };
    }

    return {
        valid: true,
        address: pointer.toString(),
        size: readSize,
        reason: '',
        range: range
    };
}

function describeModule(module) {
    const moduleRanges = rangesForModule(module);
    const protections = [];
    moduleRanges.forEach(function (range) {
        if (protections.indexOf(range.protection) === -1) {
            protections.push(range.protection);
        }
    });
    return {
        name: module.name,
        base: module.base.toString(),
        end: module.base.add(module.size).toString(),
        size: module.size,
        path: module.path || '',
        protections: protections,
        ranges: moduleRanges.slice(0, 16)
    };
}

function rangesForModule(module) {
    const moduleBase = module.base;
    const moduleEnd = module.base.add(module.size);
    const output = [];
    READABLE_PROTECTIONS.forEach(function (protection) {
        enumerateRangesForProtection(protection).forEach(function (range) {
            const start = range.base;
            const end = range.base.add(range.size);
            if (start.compare(moduleEnd) < 0 && end.compare(moduleBase) > 0) {
                output.push(describeRange(range));
            }
        });
    });
    return output;
}

function moduleForAddress(address) {
    try {
        const module = Process.findModuleByAddress(address);
        return module ? describeModule(module) : null;
    } catch (error) {
        return null;
    }
}

function processInfo() {
    return {
        arch: Process.arch,
        platform: Process.platform,
        pointerSize: Process.pointerSize,
        pageSize: Process.pageSize,
        pid: Process.id
    };
}

function detectV8Version() {
    const modules = Process.enumerateModules();
    const interesting = [];
    let confidence = 15;
    let engine = 'unknown';
    let version = '';

    modules.forEach(function (module) {
        const haystack = [module.name || '', module.path || ''].join(' ').toLowerCase();
        if (haystack.indexOf('v8') !== -1 || haystack.indexOf('chrome') !== -1 || haystack.indexOf('chromium') !== -1 || haystack.indexOf('node') !== -1 || haystack.indexOf('electron') !== -1) {
            interesting.push({
                name: module.name,
                base: module.base.toString(),
                size: module.size,
                path: module.path || ''
            });
        }
        const match = haystack.match(/(?:chrome|chromium|electron|node)[^0-9]*([0-9]{2,3}(?:\.[0-9]+){1,3})/);
        if (match && !version) {
            version = match[1];
        }
    });

    if (interesting.some(function (item) { return item.name.toLowerCase().indexOf('v8') !== -1; })) {
        engine = 'V8 module present';
        confidence += 45;
    } else if (interesting.some(function (item) { return /chrome|chromium|electron|node/i.test(item.name + ' ' + item.path); })) {
        engine = 'Chromium/V8 embedded';
        confidence += 30;
    }
    if (version) {
        confidence += 20;
    }
    if (Process.pointerSize === 8) {
        confidence += 10;
    }

    return {
        engine: engine,
        version: version || 'not detected',
        pointerSize: Process.pointerSize,
        arch: Process.arch,
        platform: Process.platform,
        pointerCompression: Process.pointerSize === 8,
        confidence: Math.min(100, confidence),
        profiles: V8_PROFILES,
        modules: interesting.slice(0, 24),
        notes: [
            'Detection is module/path based from inside the target process.',
            'Exact object offsets remain Chrome/V8-version sensitive; use profile-specific decoding as evidence, not gospel.'
        ]
    };
}

function listModules() {
    return Process.enumerateModules()
        .map(describeModule)
        .sort(function (left, right) {
            return left.name.localeCompare(right.name);
        });
}

function getModuleByName(moduleName) {
    if (typeof moduleName !== 'string' || moduleName.length === 0) {
        throw new Error('Module name is required.');
    }
    try {
        return Process.getModuleByName(moduleName);
    } catch (error) {
        const modules = Process.enumerateModules();
        const lower = moduleName.toLowerCase();
        for (let i = 0; i < modules.length; i++) {
            const path = modules[i].path || '';
            if (modules[i].name.toLowerCase() === lower || path.toLowerCase() === lower) {
                return modules[i];
            }
        }
        throw error;
    }
}

function maybeEnumerate(module, kind) {
    try {
        if (kind === 'exports') {
            return module.enumerateExports();
        }
        if (kind === 'imports') {
            return module.enumerateImports();
        }
        if (kind === 'symbols') {
            return module.enumerateSymbols();
        }
    } catch (methodError) {
        try {
            if (kind === 'exports') {
                return Module.enumerateExports(module.name);
            }
            if (kind === 'imports') {
                return Module.enumerateImports(module.name);
            }
            if (kind === 'symbols') {
                return Module.enumerateSymbols(module.name);
            }
        } catch (staticError) {
            return [];
        }
    }
    return [];
}

function describeSymbol(module, item, kind) {
    const address = item.address ? item.address.toString() : '';
    let offset = null;
    if (item.address) {
        offset = pointerDistance(module.base, item.address);
    }
    return {
        kind: kind,
        type: item.type || '',
        name: item.name || '',
        module: item.module || module.name,
        address: address,
        offset: offset,
        slot: item.slot ? item.slot.toString() : ''
    };
}

function moduleSymbols(moduleName, kind, query, limit) {
    const module = getModuleByName(moduleName);
    const symbolKind = String(kind || 'exports').toLowerCase();
    const maxItems = clampNumber(limit, 512, 1, 5000);
    const needle = String(query || '').toLowerCase();
    const items = maybeEnumerate(module, symbolKind);
    const output = [];

    for (let i = 0; i < items.length && output.length < maxItems; i++) {
        const item = items[i];
        const haystack = [item.name || '', item.type || '', item.module || ''].join(' ').toLowerCase();
        if (!needle || haystack.indexOf(needle) !== -1) {
            output.push(describeSymbol(module, item, symbolKind));
        }
    }

    return {
        module: describeModule(module),
        kind: symbolKind,
        query: query || '',
        totalScanned: items.length,
        results: output
    };
}

function searchFunctions(query, limit) {
    const needle = String(query || '').toLowerCase();
    if (!needle) {
        throw new Error('Function search query is required.');
    }

    const maxItems = clampNumber(limit, 200, 1, 2000);
    const modules = Process.enumerateModules();
    const output = [];

    for (let i = 0; i < modules.length && output.length < maxItems; i++) {
        const module = modules[i];
        const exports = maybeEnumerate(module, 'exports');
        for (let j = 0; j < exports.length && output.length < maxItems; j++) {
            const item = exports[j];
            const haystack = [item.name || '', item.type || ''].join(' ').toLowerCase();
            if (haystack.indexOf(needle) !== -1) {
                output.push(describeSymbol(module, item, 'exports'));
            }
        }
        if (output.length < maxItems) {
            const symbols = maybeEnumerate(module, 'symbols');
            for (let k = 0; k < symbols.length && output.length < maxItems; k++) {
                const symbol = symbols[k];
                const haystack = [symbol.name || '', symbol.type || ''].join(' ').toLowerCase();
                if (haystack.indexOf(needle) !== -1) {
                    output.push(describeSymbol(module, symbol, 'symbols'));
                }
            }
        }
    }

    return {
        query: query,
        results: output
    };
}

function resolveAslr(moduleName, value, mode) {
    const module = getModuleByName(moduleName);
    const selectedMode = String(mode || 'absolute').toLowerCase();
    let absolute;
    let offset;

    if (selectedMode === 'offset') {
        offset = parseBigIntAddress(value);
        absolute = pointerToBigInt(module.base) + offset;
    } else {
        absolute = parseBigIntAddress(value);
        offset = absolute - pointerToBigInt(module.base);
    }

    return {
        module: describeModule(module),
        mode: selectedMode,
        absolute: formatBigInt(absolute),
        offset: formatBigInt(offset),
        relative: module.name + '+' + formatBigInt(offset)
    };
}

function listV8Profiles() {
    return V8_PROFILES;
}

function profileById(profileId) {
    const wanted = String(profileId || 'generic-pointer-compression');
    for (let i = 0; i < V8_PROFILES.length; i++) {
        if (V8_PROFILES[i].id === wanted) {
            return V8_PROFILES[i];
        }
    }
    return V8_PROFILES[0];
}

function profileField(profile, offset) {
    for (let i = 0; i < profile.fields.length; i++) {
        if (profile.fields[i].offset === offset) {
            return profile.fields[i];
        }
    }
    return {
        offset: offset,
        label: 'In-object field #' + String(Math.max(0, (offset - 12) / 4)),
        role: 'field'
    };
}

function readMemory(address, size) {
    const pointer = toPointer(address);
    const readSize = clampNumber(size, 256, 1, 65536);
    const validation = validateMemoryAccess(address, readSize);

    if (!validation.valid) {
        throw new Error(validation.reason);
    }

    const buffer = pointer.readByteArray(readSize);

    if (buffer === null) {
        throw new Error('Memory.readByteArray returned null');
    }

    return {
        address: pointer.toString(),
        size: readSize,
        hex: bytesToHex(buffer),
        range: findContainingRange(pointer),
        module: moduleForAddress(pointer)
    };
}

function normalizeHexPattern(query) {
    if (typeof query !== 'string') {
        throw new Error('Hex query must be a string.');
    }

    const compact = query.replace(/0x/gi, '').replace(/[^0-9a-fA-F?]/g, '');
    if (compact.length < 2 || compact.length % 2 !== 0) {
        throw new Error('Hex query must contain full bytes, for example: 41 42 43.');
    }

    const bytes = [];
    for (let i = 0; i < compact.length; i += 2) {
        const byte = compact.slice(i, i + 2);
        if (!/^[0-9a-fA-F?]{2}$/.test(byte)) {
            throw new Error('Invalid hex byte in query.');
        }
        bytes.push(byte);
    }
    return bytes.join(' ');
}

function asciiToPattern(query) {
    if (typeof query !== 'string' || query.length === 0) {
        throw new Error('ASCII query cannot be empty.');
    }
    const bytes = [];
    for (let i = 0; i < query.length; i++) {
        bytes.push(query.charCodeAt(i).toString(16).padStart(2, '0'));
    }
    return bytes.join(' ');
}

function numberToPattern(query, width) {
    const text = String(query).trim();
    let value;
    if (/^0x[0-9a-fA-F]+$/.test(text)) {
        value = BigInt(text);
    } else if (/^[0-9]+$/.test(text)) {
        value = BigInt(text);
    } else {
        throw new Error('Numeric query must be decimal or hexadecimal.');
    }

    const max = 1n << BigInt(width * 8);
    if (value < 0n || value >= max) {
        throw new Error('Numeric query does not fit in the selected width.');
    }

    const bytes = [];
    for (let i = 0; i < width; i++) {
        bytes.push(hexByte(value >> BigInt(i * 8)));
    }
    return bytes.join(' ');
}

function previewMatch(address, rangeEnd) {
    try {
        const pointer = typeof address === 'string' ? ptr(address) : address;
        const available = pointerDistance(pointer, rangeEnd);
        const previewSize = Math.max(0, Math.min(32, available));
        if (previewSize === 0) {
            return { hex: '', ascii: '' };
        }
        const preview = pointer.readByteArray(previewSize);
        return {
            hex: bytesToHex(preview),
            ascii: bytesToAscii(preview)
        };
    } catch (error) {
        return { hex: '', ascii: '' };
    }
}

function scanPattern(address, size, pattern, maxResults) {
    const base = toPointer(address);
    const searchSize = clampNumber(size, 256, 1, 4194304);
    const validation = validateMemoryAccess(address, searchSize);
    if (!validation.valid) {
        throw new Error(validation.reason);
    }

    const rangeEnd = base.add(searchSize);
    const matches = Memory.scanSync(base, searchSize, pattern).slice(0, maxResults);
    return matches.map(function (match) {
        const preview = previewMatch(match.address, rangeEnd);
        return {
            address: match.address.toString(),
            offset: pointerDistance(base, match.address),
            size: match.size,
            previewHex: preview.hex,
            previewAscii: preview.ascii
        };
    });
}

function scanRegex(address, size, query, maxResults) {
    if (typeof query !== 'string' || query.length === 0) {
        throw new Error('Regex query cannot be empty.');
    }

    const base = toPointer(address);
    const searchSize = clampNumber(size, 256, 1, 4194304);
    const validation = validateMemoryAccess(address, searchSize);
    if (!validation.valid) {
        throw new Error(validation.reason);
    }

    const buffer = base.readByteArray(searchSize);
    const haystack = bytesToLatin1(buffer);
    const regex = new RegExp(query, 'g');
    const results = [];
    const rangeEnd = base.add(searchSize);
    let match;

    while ((match = regex.exec(haystack)) !== null && results.length < maxResults) {
        const pointer = base.add(match.index);
        const preview = previewMatch(pointer, rangeEnd);
        results.push({
            address: pointer.toString(),
            offset: match.index,
            size: Math.max(1, match[0].length),
            previewHex: preview.hex,
            previewAscii: preview.ascii
        });
        if (match[0].length === 0) {
            regex.lastIndex += 1;
        }
    }

    return results;
}

function searchMemory(address, size, mode, query, maxResults) {
    const limit = clampNumber(maxResults, 100, 1, 1000);
    const searchMode = String(mode || 'hex').toLowerCase();
    let pattern;

    if (searchMode === 'hex') {
        pattern = normalizeHexPattern(query);
        return {
            mode: searchMode,
            pattern: pattern,
            results: scanPattern(address, size, pattern, limit)
        };
    }
    if (searchMode === 'ascii') {
        pattern = asciiToPattern(query);
        return {
            mode: searchMode,
            pattern: pattern,
            results: scanPattern(address, size, pattern, limit)
        };
    }
    if (searchMode === 'regex') {
        return {
            mode: searchMode,
            pattern: String(query),
            results: scanRegex(address, size, query, limit)
        };
    }
    if (searchMode === 'ptr' || searchMode === 'pointer') {
        pattern = numberToPattern(query, Process.pointerSize);
        return {
            mode: 'pointer',
            pattern: pattern,
            results: scanPattern(address, size, pattern, limit)
        };
    }
    if (searchMode === 'u32') {
        pattern = numberToPattern(query, 4);
        return {
            mode: searchMode,
            pattern: pattern,
            results: scanPattern(address, size, pattern, limit)
        };
    }
    if (searchMode === 'u64') {
        pattern = numberToPattern(query, 8);
        return {
            mode: searchMode,
            pattern: pattern,
            results: scanPattern(address, size, pattern, limit)
        };
    }

    throw new Error('Unsupported memory search mode.');
}

function primitiveScanMarker(mode, query, options) {
    const opts = options || {};
    const maxRanges = clampNumber(opts.maxRanges, 80, 1, 1024);
    const maxBytes = clampNumber(opts.maxBytes, 65536, 256, 4194304);
    const maxResults = clampNumber(opts.maxResults, 200, 1, 2000);
    const protection = String(opts.protection || 'readable');
    const heapOnly = Boolean(opts.heapOnly);
    const writableOnly = Boolean(opts.writableOnly);
    const ranges = enumerateReadableRanges(null, 8192);
    const results = [];
    const errors = [];
    let scanned = 0;

    for (let i = 0; i < ranges.length && scanned < maxRanges && results.length < maxResults; i++) {
        const range = ranges[i];
        const tags = range.tags || [];
        const isWritable = range.protection.indexOf('w') !== -1;
        const isExecutable = range.protection.indexOf('x') !== -1;
        const isHeapLike = tags.indexOf('heap') !== -1 || (!range.filePath && isWritable);

        if (protection === 'writable' && !isWritable) {
            continue;
        }
        if (protection === 'executable' && !isExecutable) {
            continue;
        }
        if (heapOnly && !isHeapLike) {
            continue;
        }
        if (writableOnly && !isWritable) {
            continue;
        }

        scanned += 1;
        try {
            const size = Math.min(range.size, maxBytes);
            const found = searchMemory(range.base, size, mode, query, maxResults - results.length).results;
            found.forEach(function (item) {
                const address = ptr(item.address);
                results.push({
                    address: item.address,
                    offset: item.offset,
                    size: item.size,
                    previewHex: item.previewHex,
                    previewAscii: item.previewAscii,
                    range: range,
                    module: moduleForAddress(address)
                });
            });
        } catch (error) {
            errors.push({
                range: range.base + '-' + range.end,
                reason: String(error.message || error)
            });
        }
    }

    return {
        mode: String(mode || 'hex'),
        query: String(query || ''),
        rangesScanned: scanned,
        maxRanges: maxRanges,
        maxBytes: maxBytes,
        results: results,
        errors: errors.slice(0, 30)
    };
}

function concreteHexBytes(pattern, limit) {
    const normalized = normalizeHexPattern(pattern);
    if (normalized.indexOf('?') !== -1) {
        throw new Error('Safe write pattern cannot contain wildcards.');
    }
    const bytes = normalized.split(/\s+/).filter(Boolean).map(function (item) {
        return parseInt(item, 16) & 0xff;
    });
    const maxBytes = clampNumber(limit, 4, 1, 16);
    if (bytes.length < 1) {
        throw new Error('Safe write pattern cannot be empty.');
    }
    if (bytes.length > maxBytes) {
        throw new Error('Safe write pattern is too long for the configured limit.');
    }
    return bytes;
}

function safeWriteValidate(address, pattern, limit) {
    const pointer = toPointer(address);
    const bytes = concreteHexBytes(pattern, limit);
    const range = findContainingRange(pointer);

    if (range === null) {
        throw new Error('Address is not inside a readable mapped range.');
    }
    if (range.protection.indexOf('w') === -1) {
        throw new Error('Range is not writable; refusing safe write validation.');
    }

    const end = pointer.add(bytes.length);
    const rangeEnd = ptr(range.end);
    if (end.compare(rangeEnd) > 0) {
        throw new Error('Safe write would cross the mapped range boundary.');
    }

    const beforeBuffer = pointer.readByteArray(bytes.length);
    const beforeBytes = Array.from(new Uint8Array(beforeBuffer));
    const beforeHex = bytesToHex(beforeBuffer);

    Memory.writeByteArray(pointer, bytes);
    const writtenBuffer = pointer.readByteArray(bytes.length);
    const writtenBytes = Array.from(new Uint8Array(writtenBuffer));
    const writtenHex = bytesToHex(writtenBuffer);
    const expectedHex = bytes.map(function (byte) {
        return byte.toString(16).padStart(2, '0');
    }).join('');

    Memory.writeByteArray(pointer, beforeBytes);
    const restoredBuffer = pointer.readByteArray(bytes.length);
    const restoredBytes = Array.from(new Uint8Array(restoredBuffer));
    const restoredHex = bytesToHex(restoredBuffer);

    const writeConfirmed = writtenHex.toLowerCase() === expectedHex.toLowerCase();
    const restoreConfirmed = restoredHex.toLowerCase() === beforeHex.toLowerCase();

    return {
        address: pointer.toString(),
        size: bytes.length,
        range: range,
        module: moduleForAddress(pointer),
        expectedHex: expectedHex,
        originalHex: beforeHex,
        writtenHex: writtenHex,
        restoredHex: restoredHex,
        writeConfirmed: writeConfirmed,
        restoreConfirmed: restoreConfirmed,
        confirmed: writeConfirmed && restoreConfirmed,
        warning: 'A short pattern was written and restored inside a writable range.'
    };
}

function interpretTagged32(value) {
    const unsignedValue = value >>> 0;

    if ((unsignedValue & 1) === 0) {
        return {
            kind: 'Smi',
            detail: 'small integer',
            smiValue: value >> 1,
            tag: '0'
        };
    }

    if ((unsignedValue & 3) === 1) {
        return {
            kind: 'Heap object',
            detail: 'strong compressed tagged pointer',
            tag: '01'
        };
    }

    if ((unsignedValue & 3) === 3) {
        return {
            kind: 'Weak/ref',
            detail: 'weak or special compressed tagged pointer',
            tag: '11'
        };
    }

    return {
        kind: 'Tagged',
        detail: 'unknown tag',
        tag: String(unsignedValue & 3)
    };
}

function decompressTagged32(value, cageBase) {
    const unsignedValue = BigInt(value >>> 0);
    const taggedAddress = cageBase + unsignedValue;
    const tag = unsignedValue & 3n;
    const heapObjectAddress = taggedAddress - (unsignedValue & 1n);

    return {
        compressed: hex32(value),
        cageBase: formatBigInt(cageBase),
        taggedAddress: formatBigInt(taggedAddress),
        heapObjectAddress: formatBigInt(heapObjectAddress),
        tag: tag.toString()
    };
}

function analyzeV8(address, profileId, cageBaseOverride) {
    const base = toPointer(address);
    const profile = profileById(profileId);
    const cageBase = normalizeCageBase(base, cageBaseOverride);
    const slotBytes = 16 * 4;
    const range = findContainingRange(base);
    const mod = moduleForAddress(base);
    const access = validateMemoryAccess(base.toString(), slotBytes);

    if (!access.valid) {
        return {
            address: base.toString(),
            cageBase: formatBigInt(cageBase),
            profile: profile,
            range: range,
            module: mod,
            pointerSize: Process.pointerSize,
            fields: [],
            classification: {
                type: 'Unreadable address',
                confidence: 0,
                reasons: [access.reason]
            },
            error: access.reason,
            memoryAccess: access
        };
    }

    const fields = [];
    try {
        for (let i = 0; i < 16; i++) {
            const offset = i * 4;
            const slot = base.add(offset);
            const value = slot.readU32();
            const decoded = interpretTagged32(value);
            const profileFieldInfo = profileField(profile, offset);
            let decompressed = null;
            if (decoded.kind === 'Heap object' || decoded.kind === 'Weak/ref') {
                decompressed = decompressTagged32(value, cageBase);
            }
            fields.push({
                offset: offset,
                address: slot.toString(),
                value: value >>> 0,
                hex: hex32(value),
                label: profileFieldInfo.label,
                role: profileFieldInfo.role,
                kind: decoded.kind,
                detail: decoded.detail,
                smiValue: decoded.smiValue === undefined ? null : decoded.smiValue,
                tag: decoded.tag,
                decompressed: decompressed
            });
        }
    } catch (error) {
        const errMsg = String(error.message || error);
        return {
            address: base.toString(),
            cageBase: formatBigInt(cageBase),
            profile: profile,
            range: range,
            module: mod,
            pointerSize: Process.pointerSize,
            fields: fields,
            classification: {
                type: 'Memory read fault',
                confidence: 0,
                reasons: [errMsg]
            },
            error: errMsg,
            memoryAccess: access
        };
    }

    return {
        address: base.toString(),
        cageBase: formatBigInt(cageBase),
        profile: profile,
        range: range,
        module: mod,
        pointerSize: Process.pointerSize,
        fields: fields,
        classification: classifyObjectFromFields(fields),
        error: null,
        memoryAccess: access
    };
}

function classifyObjectFromFields(fields) {
    const reasons = [];
    let best = { type: 'Unknown HeapObject', confidence: 20 };
    const byRole = {};
    fields.forEach(function (field) {
        byRole[field.role] = field;
    });

    const map = byRole.map;
    const elements = byRole.elements;
    const length = byRole.length || byRole.byteLength;
    const backingLow = byRole.backingStoreLow;
    const backingHigh = byRole.backingStoreHigh;
    const payload = byRole.payload;
    const shared = byRole.shared;
    const context = byRole.context;

    if (map && map.decompressed) {
        reasons.push('map pointer decodes');
        best.confidence += 18;
    }
    if (elements && elements.decompressed) {
        reasons.push('elements pointer decodes');
    }
    if (length && length.kind === 'Smi') {
        reasons.push('length-like Smi');
    }

    if (backingLow && (backingLow.decompressed || backingLow.value !== 0) && backingHigh) {
        best = { type: 'ArrayBuffer / backing-store candidate', confidence: 64 };
        reasons.push('backing-store-like fields');
    } else if (length && length.kind === 'Smi' && elements && elements.decompressed) {
        best = { type: 'JSArray candidate', confidence: 72 };
        reasons.push('Smi length plus elements pointer');
    } else if (payload && length && length.kind === 'Smi') {
        best = { type: 'String candidate', confidence: 58 };
        reasons.push('length plus payload-like field');
    } else if ((shared && shared.decompressed) || (context && context.decompressed)) {
        best = { type: 'JSFunction candidate', confidence: 60 };
        reasons.push('shared/context/code-like pointers');
    } else if (map && map.decompressed) {
        best = { type: 'JSObject candidate', confidence: 52 };
        reasons.push('object header shape');
    }

    return {
        type: best.type,
        confidence: Math.min(100, best.confidence + Math.min(18, reasons.length * 4)),
        reasons: reasons
    };
}

function classifyObject(address, profileId, cageBaseOverride) {
    const profiles = V8_PROFILES;
    const results = profiles.map(function (profile) {
        const analysis = analyzeV8(address, profile.id, cageBaseOverride);
        return {
            profile: profile,
            classification: analysis.classification,
            fields: analysis.fields.slice(0, 8),
            error: analysis.error || null
        };
    }).sort(function (left, right) {
        return right.classification.confidence - left.classification.confidence;
    });

    return {
        address: toPointer(address).toString(),
        best: results[0],
        candidates: results,
        version: detectV8Version()
    };
}

rpc.exports = {
    processInfo: processInfo,
    detectV8: detectV8Version,
    listModules: listModules,
    listV8Profiles: listV8Profiles,
    listRanges: function (protections, limit) {
        return enumerateReadableRanges(protections, limit);
    },
    moduleSymbols: moduleSymbols,
    searchFunctions: searchFunctions,
    resolveAslr: resolveAslr,
    validateMemoryAccess: validateMemoryAccess,
    readMemory: readMemory,
    searchMemory: searchMemory,
    primitiveScanMarker: primitiveScanMarker,
    safeWriteValidate: safeWriteValidate,
    classifyObject: classifyObject,
    analyzeV8: analyzeV8
};
"""


def run_http_server():
    global httpd_instance
    static_dir = os.path.join(os.path.dirname(__file__), "static")
    handler = partial(SimpleHTTPRequestHandler, directory=static_dir)
    server_address = ("", HTTP_PORT)
    httpd_instance = ThreadingHTTPServer(server_address, handler)
    print(f"[+] KittyV8 Web Interface available at http://localhost:{HTTP_PORT}/")
    try:
        httpd_instance.serve_forever()
    finally:
        httpd_instance = None


def shutdown_http_server():
    """Stop the static HTTP server (safe to call from any thread)."""
    global httpd_instance
    srv = httpd_instance
    if srv is None:
        return
    try:
        srv.shutdown()
    except Exception:
        pass
    try:
        srv.server_close()
    except Exception:
        pass
    httpd_instance = None


def validate_address(address):
    if not isinstance(address, str) or not HEX_ADDRESS_RE.fullmatch(address):
        raise ValueError("Address must be a hexadecimal value such as 0x7ff...")
    return address.lower()


def validate_read_size(size):
    try:
        parsed = int(size)
    except (TypeError, ValueError):
        parsed = 256
    return max(1, min(MAX_READ_SIZE, parsed))


def validate_search_size(size):
    try:
        parsed = int(size)
    except (TypeError, ValueError):
        parsed = 4096
    return max(1, min(MAX_SEARCH_SIZE, parsed))


def timestamp_ms():
    return int(time.time() * 1000)


def camel_to_snake(name):
    return re.sub(r"(?<!^)(?=[A-Z])", "_", name).lower()


def append_trace_event(kind, message="", **data):
    event = {
        "ts": timestamp_ms(),
        "kind": kind,
        "message": message,
        **data,
    }
    trace_events.append(event)
    del trace_events[:-5000]
    return event


def require_frida():
    if frida is None:
        raise RuntimeError("Frida Python bindings are not installed. Install frida to enumerate and attach to processes.")
    return frida


def unload_current_session():
    global session, agent_script, lab_script, trace_script, attached_pid

    with script_lock:
        if trace_script is not None:
            try:
                trace_script.unload()
            except Exception:
                pass
            trace_script = None

        if lab_script is not None:
            try:
                lab_script.unload()
            except Exception:
                pass
            lab_script = None

        if agent_script is not None:
            try:
                agent_script.unload()
            except Exception:
                pass
            agent_script = None

        if session is not None:
            try:
                session.detach()
            except Exception:
                pass
            session = None

        attached_pid = None


def on_agent_message(message, data):
    if message.get("type") == "error":
        stack = message.get("stack") or message.get("description") or message
        print(f"[-] Frida agent error: {stack}")


def call_agent(export_name, *args):
    with script_lock:
        if agent_script is None:
            raise RuntimeError("Not attached to any process.")

        exports = getattr(agent_script, "exports_sync", None)
        if exports is None:
            exports = agent_script.exports

        return getattr(exports, export_name)(*args)


def call_script_export(script, method_name, *args):
    if script is None:
        raise RuntimeError("No script is loaded.")

    exports = getattr(script, "exports_sync", None)
    if exports is None:
        exports = script.exports

    candidates = [method_name, camel_to_snake(method_name)]
    for candidate in dict.fromkeys(candidates):
        if hasattr(exports, candidate):
            return getattr(exports, candidate)(*args)

    raise RuntimeError(f"RPC export not found: {method_name}")


async def send_json(websocket, payload):
    await websocket.send(json.dumps(payload, default=str))


async def send_error(websocket, message):
    await send_json(websocket, {"type": "error", "message": str(message)})


def forward_script_message(websocket, source, loop):
    def _handler(message, data):
        payload = message.get("payload")
        binary = data.hex() if isinstance(data, (bytes, bytearray)) else None

        if message.get("type") == "error":
            event = append_trace_event(
                "error",
                message.get("description", "Frida script error"),
                source=source,
                stack=message.get("stack", ""),
            )
            outgoing_type = "lab_error" if source == "lab" else "trace_event"
            outgoing = (
                {"type": outgoing_type, "data": event}
                if source == "trace"
                else {"type": outgoing_type, "data": event}
            )
        elif source == "trace":
            event_data = payload if isinstance(payload, dict) else {"message": str(payload)}
            event = append_trace_event(
                event_data.get("kind", "trace"),
                event_data.get("message", ""),
                **{k: v for k, v in event_data.items() if k not in ("kind", "message")},
            )
            outgoing = {"type": "trace_event", "data": event}
        else:
            outgoing = {
                "type": "lab_message",
                "data": {
                    "ts": timestamp_ms(),
                    "payload": payload,
                    "binary": binary,
                },
            }

        asyncio.run_coroutine_threadsafe(send_json(websocket, outgoing), loop)

    return _handler


def build_trace_script(config):
    module_name = str(config.get("module") or "")
    symbol_name = str(config.get("symbol") or "")
    address = str(config.get("address") or "")
    symbol_filter = str(config.get("filter") or "")
    mode = str(config.get("mode") or "trace")
    max_hooks = max(1, min(int(config.get("maxHooks") or 32), 256))
    include_backtrace = bool(config.get("backtrace", True))

    return f"""
'use strict';

const config = {json.dumps({
        "module": module_name,
        "symbol": symbol_name,
        "address": address,
        "filter": symbol_filter,
        "mode": mode,
        "maxHooks": max_hooks,
        "backtrace": include_backtrace,
    })};

function now() {{
    return Date.now();
}}

function safeString(value) {{
    try {{
        return value === null || value === undefined ? '' : value.toString();
    }} catch (error) {{
        return '<unprintable>';
    }}
}}

function safeJson(value) {{
    try {{
        return value === null || value === undefined ? '' : JSON.stringify(value);
    }} catch (error) {{
        return safeString(value);
    }}
}}

function stackFromContext(context) {{
    if (!config.backtrace) {{
        return [];
    }}
    try {{
        return Thread.backtrace(context, Backtracer.ACCURATE)
            .slice(0, 12)
            .map(function (address) {{
                return DebugSymbol.fromAddress(address).toString();
            }});
    }} catch (error) {{
        return [];
    }}
}}

function sendEvent(event) {{
    event.ts = now();
    send(event);
}}

Process.setExceptionHandler(function (details) {{
    sendEvent({{
        kind: 'crash',
        message: details.type || 'process exception',
        address: safeString(details.address),
        memory: safeJson(details.memory),
        context: safeJson(details.context)
    }});
    return false;
}});

function hookOne(name, address) {{
    Interceptor.attach(address, {{
        onEnter: function (args) {{
            const callArgs = [];
            for (let i = 0; i < 6; i++) {{
                callArgs.push(safeString(args[i]));
            }}
            sendEvent({{
                kind: config.mode === 'breakpoint' ? 'breakpoint' : 'call',
                message: name,
                name: name,
                address: safeString(address),
                threadId: this.threadId,
                returnAddress: safeString(this.returnAddress),
                args: callArgs,
                backtrace: stackFromContext(this.context)
            }});
        }},
        onLeave: function (retval) {{
            if (config.mode !== 'breakpoint') {{
                sendEvent({{
                    kind: 'return',
                    message: name,
                    name: name,
                    address: safeString(address),
                    retval: safeString(retval),
                    threadId: this.threadId
                }});
            }}
        }}
    }});
}}

function resolveTargets() {{
    const targets = [];
    if (config.address && /^0x[0-9a-fA-F]+$/.test(config.address)) {{
        targets.push({{ name: config.address, address: ptr(config.address) }});
        return targets;
    }}

    if (config.symbol) {{
        const address = Module.findExportByName(config.module || null, config.symbol);
        if (address === null) {{
            throw new Error('Symbol not found: ' + config.symbol);
        }}
        targets.push({{ name: config.symbol, address: address }});
        return targets;
    }}

    if (!config.module) {{
        throw new Error('Provide an address, symbol, or module.');
    }}

    const module = Process.getModuleByName(config.module);
    const needle = (config.filter || '').toLowerCase();
    module.enumerateExports()
        .filter(function (item) {{
            return item.type === 'function' && (!needle || item.name.toLowerCase().indexOf(needle) !== -1);
        }})
        .slice(0, config.maxHooks)
        .forEach(function (item) {{
            targets.push({{ name: module.name + '!' + item.name, address: item.address }});
        }});
    return targets;
}}

const targets = resolveTargets();
targets.forEach(function (target) {{
    hookOne(target.name, target.address);
}});

sendEvent({{
    kind: 'hook',
    message: 'Installed ' + targets.length + ' hook(s)',
    count: targets.length,
    mode: config.mode,
    module: config.module,
    symbol: config.symbol,
    address: config.address
}});

rpc.exports = {{
    status: function () {{
        return {{ hooks: targets.length, mode: config.mode }};
    }}
}};
"""


async def send_snapshot(websocket):
    info = call_agent("process_info")
    modules = call_agent("list_modules")
    ranges = call_agent("list_ranges", None, 4096)
    v8_profiles = call_agent("list_v8_profiles")

    await send_json(websocket, {"type": "process_info", "data": info})
    await send_json(websocket, {"type": "modules", "data": modules})
    await send_json(websocket, {"type": "ranges", "data": ranges})
    await send_json(websocket, {"type": "v8_profiles", "data": v8_profiles})


_cdp_bridge_mod = None


def _cdp_bridge():
    global _cdp_bridge_mod
    if _cdp_bridge_mod is None:
        sibling = os.path.join(os.path.dirname(os.path.abspath(__file__)), "cdp_bridge.py")
        if os.path.isfile(sibling):
            spec = importlib.util.spec_from_file_location("_kittyv8_cdp_bridge", sibling)
            if spec and spec.loader:
                mod = importlib.util.module_from_spec(spec)
                spec.loader.exec_module(mod)
                _cdp_bridge_mod = mod
        if _cdp_bridge_mod is None:
            try:
                from interfaces.kittyv8 import cdp_bridge as _cdp_bridge_mod
            except ImportError:
                try:
                    from interfaces.web_debugger import cdp_bridge as _cdp_bridge_mod
                except ImportError:
                    import cdp_bridge as _cdp_bridge_mod  # noqa: F401
    return _cdp_bridge_mod


async def handle_action(websocket, data):
    global session, agent_script, lab_script, trace_script, attached_pid

    action = data.get("action")
    loop = asyncio.get_running_loop()

    if action == "list_processes":
        frida_api = require_frida()
        device = frida_api.get_local_device()
        browser_tokens = ("chrome", "chromium", "brave", "edge", "opera", "vivaldi", "electron", "node")
        processes = [
            chromium_process_metadata(process.pid, process.name)
            for process in device.enumerate_processes()
            if any(token in process.name.lower() for token in browser_tokens)
        ]
        processes.sort(key=process_sort_key)
        await send_json(websocket, {"type": "processes", "data": processes})
        return

    if action == "attach":
        pid = int(data.get("pid"))
        unload_current_session()

        frida_api = require_frida()
        device = frida_api.get_local_device()
        with script_lock:
            session = device.attach(pid)
            agent_script = session.create_script(AGENT_SOURCE)
            agent_script.on("message", on_agent_message)
            agent_script.load()
            attached_pid = pid

        await send_json(websocket, {"type": "attached", "pid": pid})
        await send_json(websocket, {"type": "trace_event", "data": append_trace_event("attach", f"Attached to PID {pid}", pid=pid)})
        await send_snapshot(websocket)
        return

    if action == "snapshot":
        await send_snapshot(websocket)
        return

    if action == "list_modules":
        await send_json(websocket, {"type": "modules", "data": call_agent("list_modules")})
        return

    if action == "list_v8_profiles":
        await send_json(websocket, {"type": "v8_profiles", "data": call_agent("list_v8_profiles")})
        return

    if action == "detect_v8":
        await send_json(websocket, {"type": "v8_detection", "data": call_agent("detect_v8")})
        return

    if action == "list_ranges":
        protections = data.get("protections")
        limit = int(data.get("limit", 4096))
        await send_json(websocket, {"type": "ranges", "data": call_agent("list_ranges", protections, limit)})
        return

    if action == "read_memory":
        address = validate_address(data.get("address"))
        size = validate_read_size(data.get("size", 256))
        result = call_agent("read_memory", address, size)
        await send_json(websocket, {"type": "memory_data", "data": result})
        await send_json(websocket, {"type": "trace_event", "data": append_trace_event("read", f"Read {size} bytes", address=address, size=size)})
        return

    if action == "validate_memory":
        address = validate_address(data.get("address"))
        size = validate_read_size(data.get("size", 1))
        result = call_agent("validate_memory_access", address, size)
        await send_json(websocket, {"type": "memory_validation", "data": result})
        return

    if action == "search_memory":
        address = validate_address(data.get("address"))
        size = validate_search_size(data.get("size", 4096))
        mode = str(data.get("mode", "hex"))
        query = str(data.get("query", ""))
        max_results = int(data.get("maxResults", 100))
        result = call_agent("search_memory", address, size, mode, query, max_results)
        await send_json(websocket, {"type": "memory_search_results", "data": result})
        return

    if action == "primitive_scan_marker":
        mode = str(data.get("mode", "hex"))
        query = str(data.get("query", ""))
        options = data.get("options", {})
        if not isinstance(options, dict):
            options = {}
        result = call_agent("primitive_scan_marker", mode, query, options)
        await send_json(websocket, {"type": "primitive_scan_results", "data": result})
        return

    if action == "safe_write_validate":
        address = validate_address(data.get("address"))
        pattern = str(data.get("pattern", ""))
        limit = max(1, min(int(data.get("limit", 4)), 16))
        result = call_agent("safe_write_validate", address, pattern, limit)
        await send_json(websocket, {"type": "safe_write_result", "data": result})
        await send_json(websocket, {"type": "trace_event", "data": append_trace_event("write_validate", "Safe write validator completed", address=address, size=result.get("size"), confirmed=result.get("confirmed"))})
        return

    if action == "module_symbols":
        module_name = str(data.get("module", ""))
        kind = str(data.get("kind", "exports"))
        query = str(data.get("query", ""))
        limit = int(data.get("limit", 512))
        result = call_agent("module_symbols", module_name, kind, query, limit)
        await send_json(websocket, {"type": "module_symbols", "data": result})
        return

    if action == "search_functions":
        query = str(data.get("query", ""))
        limit = int(data.get("limit", 200))
        result = call_agent("search_functions", query, limit)
        await send_json(websocket, {"type": "function_search_results", "data": result})
        return

    if action == "resolve_aslr":
        module_name = str(data.get("module", ""))
        value = validate_address(data.get("value"))
        mode = str(data.get("mode", "absolute"))
        result = call_agent("resolve_aslr", module_name, value, mode)
        await send_json(websocket, {"type": "aslr_resolution", "data": result})
        return

    if action == "analyze_v8":
        address = validate_address(data.get("address"))
        profile = str(data.get("profile", "generic-pointer-compression"))
        cage_base = data.get("cageBase")
        if cage_base:
            cage_base = validate_address(cage_base)
        result = call_agent("analyze_v8", address, profile, cage_base)
        await send_json(websocket, {"type": "v8_analysis", "data": result})
        return

    if action == "classify_object":
        address = validate_address(data.get("address"))
        profile = str(data.get("profile", "generic-pointer-compression"))
        cage_base = data.get("cageBase")
        if cage_base:
            cage_base = validate_address(cage_base)
        result = call_agent("classify_object", address, profile, cage_base)
        await send_json(websocket, {"type": "object_classification", "data": result})
        return

    if action == "lab_load_script":
        if session is None:
            raise RuntimeError("Not attached to any process.")
        code = str(data.get("code", ""))
        if not code.strip():
            raise RuntimeError("Frida Lab script is empty.")

        try:
            with script_lock:
                if lab_script is not None:
                    try:
                        lab_script.unload()
                    except Exception:
                        pass
                lab_script = session.create_script(code)
                lab_script.on("message", forward_script_message(websocket, "lab", loop))
                lab_script.load()
        except Exception as exc:
            with script_lock:
                lab_script = None
            event = append_trace_event("error", f"Frida Lab load failed: {exc}", source="lab")
            await send_json(websocket, {"type": "lab_status", "data": {"loaded": False, "message": "Load failed"}})
            await send_json(websocket, {"type": "lab_error", "data": {"message": str(exc), "stack": traceback.format_exc()}})
            await send_json(websocket, {"type": "trace_event", "data": event})
            return

        event = append_trace_event("lab_reload", "Frida Lab script loaded")
        await send_json(websocket, {"type": "lab_status", "data": {"loaded": True, "message": "Script loaded"}})
        await send_json(websocket, {"type": "trace_event", "data": event})
        return

    if action == "lab_unload_script":
        with script_lock:
            if lab_script is not None:
                lab_script.unload()
                lab_script = None
        event = append_trace_event("lab_unload", "Frida Lab script unloaded")
        await send_json(websocket, {"type": "lab_status", "data": {"loaded": False, "message": "Script unloaded"}})
        await send_json(websocket, {"type": "trace_event", "data": event})
        return

    if action == "lab_rpc_call":
        method = str(data.get("method", ""))
        args = data.get("args", [])
        if not isinstance(args, list):
            raise RuntimeError("RPC args must be a JSON array.")
        result = call_script_export(lab_script, method, *args)
        await send_json(websocket, {"type": "lab_rpc_result", "data": {"method": method, "result": result}})
        return

    if action == "trace_start":
        if session is None:
            raise RuntimeError("Not attached to any process.")
        config = data.get("config", {})
        if not isinstance(config, dict):
            raise RuntimeError("Trace config must be an object.")
        source = build_trace_script(config)

        try:
            with script_lock:
                if trace_script is not None:
                    try:
                        trace_script.unload()
                    except Exception:
                        pass
                trace_script = session.create_script(source)
                trace_script.on("message", forward_script_message(websocket, "trace", loop))
                trace_script.load()
        except Exception as exc:
            with script_lock:
                trace_script = None
            event = append_trace_event("error", f"Trace start failed: {exc}", source="trace")
            await send_json(websocket, {"type": "trace_status", "data": {"running": False, "message": "Trace failed"}})
            await send_json(websocket, {"type": "trace_event", "data": event})
            return

        await send_json(websocket, {"type": "trace_status", "data": {"running": True, "message": "Tracing script loaded"}})
        return

    if action == "trace_stop":
        with script_lock:
            if trace_script is not None:
                trace_script.unload()
                trace_script = None
        event = append_trace_event("trace_stop", "Tracing stopped")
        await send_json(websocket, {"type": "trace_status", "data": {"running": False, "message": "Tracing stopped"}})
        await send_json(websocket, {"type": "trace_event", "data": event})
        return

    if action == "trace_export":
        await send_json(websocket, {"type": "trace_export", "data": {"events": trace_events}})
        return

    if action == "chrome_devtools_launch":
        binary = str(data.get("binary", "") or "")
        try:
            port = int(data.get("port", 9222))
        except (TypeError, ValueError):
            port = 9222
        temp_profile = bool(data.get("tempProfile", True))
        user_data = str(data.get("userDataDir", "") or "").strip() or None
        try:
            info = _kittyv8_launch_chrome_devtools(binary, port, temp_profile, user_data)
        except Exception as exc:
            await send_json(websocket, {"type": "chrome_launch_result", "data": {"ok": False, "error": str(exc)}})
            return
        await send_json(websocket, {"type": "chrome_launch_result", "data": {"ok": True, **info}})
        return

    if action == "cdp_list_targets":
        cdp = _cdp_bridge()
        host = str(data.get("host", "127.0.0.1")).strip() or "127.0.0.1"
        port = int(data.get("port", 9222))
        try:
            raw = await cdp.cdp_fetch_targets(host, port)
            pages = cdp.cdp_page_targets(raw)
        except cdp.CDPError as exc:
            await send_json(websocket, {"type": "cdp_result", "data": {"ok": False, "error": str(exc)}})
            return
        await send_json(
            websocket,
            {
                "type": "cdp_targets",
                "data": {
                    "ok": True,
                    "targets": pages,
                    "rawCount": len(raw),
                    "pageCount": len(pages),
                },
            },
        )
        return

    if action == "cdp_evaluate_js":
        cdp = _cdp_bridge()
        ws_url = str(data.get("webSocketDebuggerUrl", "")).strip()
        expression = str(data.get("expression", ""))
        await_promise = bool(data.get("awaitPromise", True))
        try:
            result = await cdp.cdp_evaluate_expression(ws_url, expression, await_promise=await_promise)
            await send_json(websocket, {"type": "cdp_result", "data": {"ok": True, "result": result}})
        except (cdp.CDPError, ValueError) as exc:
            await send_json(websocket, {"type": "cdp_result", "data": {"ok": False, "error": str(exc)}})
        return

    if action == "cdp_load_html":
        cdp = _cdp_bridge()
        ws_url = str(data.get("webSocketDebuggerUrl", "")).strip()
        html = str(data.get("html", ""))
        try:
            result = await cdp.cdp_navigate_html(ws_url, html)
            await send_json(websocket, {"type": "cdp_result", "data": {"ok": True, "result": result}})
        except (cdp.CDPError, ValueError) as exc:
            await send_json(websocket, {"type": "cdp_result", "data": {"ok": False, "error": str(exc)}})
        return

    await send_error(websocket, f"Unknown action: {action}")


async def ws_handler(websocket, path=None):
    print("[+] WebSocket client connected")
    try:
        async for message in websocket:
            try:
                data = json.loads(message)
                await handle_action(websocket, data)
            except Exception as exc:
                await send_json(websocket, {"type": "trace_event", "data": append_trace_event("error", str(exc))})
                await send_error(websocket, exc)
    except websockets.exceptions.ConnectionClosed:
        print("[-] WebSocket client disconnected")


async def start_ws_server():
    print(f"[+] WebSocket Server running on ws://localhost:{WS_PORT}")
    async with websockets.serve(ws_handler, "localhost", WS_PORT):
        try:
            await asyncio.Future()
        except asyncio.CancelledError:
            pass


if __name__ == "__main__":
    http_thread = threading.Thread(target=run_http_server, daemon=True)
    http_thread.start()

    try:
        asyncio.run(start_ws_server())
    except KeyboardInterrupt:
        pass
    finally:
        shutdown_http_server()
        unload_current_session()
        if http_thread.is_alive():
            http_thread.join(timeout=5.0)
    print("[-] KittyV8 stopped.", flush=True)
