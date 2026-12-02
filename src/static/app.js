const params = new URLSearchParams(window.location.search);
const httpPort = Number(window.location.port) || 8080;
const WS_PORT = Number(params.get('wsPort')) || (httpPort === 8080 ? 8081 : httpPort + 1);
const WS_SCHEME = window.location.protocol === 'https:' ? 'wss' : 'ws';
const WS_HOST = window.location.hostname || 'localhost';
const ws = new WebSocket(`${WS_SCHEME}://${WS_HOST}:${WS_PORT}`);

const STORAGE_KEYS = {
    activeTab: 'kittyV8.activeTab',
    layouts: 'kittyV8.layouts'
};

function readmeDemoScene() {
    const value = new URLSearchParams(window.location.search).get('readme_demo');
    if (!value) {
        return null;
    }
    return value === '1' ? 'inspect' : value;
}

const LAYOUT_VARS = {
    inspect: '--layout-inspect-left',
    workbench: '--layout-workbench-left',
    v8: '--layout-v8-left',
    primitiveLeft: '--layout-primitive-left',
    primitiveDetail: '--layout-primitive-detail',
    modules: '--layout-modules-left',
    lab: '--layout-lab-left',
    tracing: '--layout-tracing-left',
    page: '--layout-page-left'
};

const BOOKMARK_LABELS = {
    'interesting-object': 'Interesting object',
    rwx: 'RWX',
    'candidate-heap-object': 'Candidate heap object'
};

const PRIMITIVE_CHECKS = [
    ['leak', 'Leak normalized'],
    ['marker', 'Controlled marker located'],
    ['read', 'Readable candidate'],
    ['write', 'Writable candidate'],
    ['v8', 'V8 object decodable'],
    ['diff', 'A/B diff observed'],
    ['trace', 'Trace proof captured']
];

const state = {
    attached: false,
    pid: null,
    processInfo: null,
    processes: [],
    modules: [],
    ranges: [],
    selectedRange: null,
    selectedModule: null,
    currentRead: null,
    lastAddress: null,
    activeTab: 'inspect',
    v8Profiles: [],
    v8Graph: [],
    currentV8: null,
    labLoaded: false,
    traceRunning: false,
    traceEvents: [],
    bookmarks: [],
    addressNotes: {},
    runs: [],
    runComparison: null,
    primitiveLeaks: [],
    primitiveCandidates: [],
    primitiveSelectedId: null,
    primitiveProofs: [],
    primitiveChecks: Object.fromEntries(PRIMITIVE_CHECKS.map(([key]) => [key, false])),
    primitiveScan: null,
    primitivePendingScan: null,
    primitiveAuto: {
        marker: '',
        phase: 'idle',
        armed: false,
        beforeCount: null,
        afterCount: null
    },
    commandItems: [],
    commandIndex: 0,
    snapshotPending: false,
    workspaceLoadedAt: null,
    workspaceKey: null,
    snapshots: {
        a: null,
        b: null
    },
    history: [],
    cdpTargets: []
};

const el = {
    tabButtons: Array.from(document.querySelectorAll('.tab-button')),
    tabPanels: Array.from(document.querySelectorAll('.tab-panel')),
    resizeHandles: Array.from(document.querySelectorAll('.resize-handle')),
    commandOverlay: document.getElementById('command-overlay'),
    commandInput: document.getElementById('command-input'),
    commandResults: document.getElementById('command-results'),
    toastRegion: document.getElementById('toast-region'),
    statusBar: document.getElementById('status-bar'),
    targetSummary: document.getElementById('target-summary'),
    statusPid: document.getElementById('status-pid'),
    statusArch: document.getElementById('status-arch'),
    statusPointer: document.getElementById('status-pointer'),
    statusRange: document.getElementById('status-range'),
    processInfo: document.getElementById('process-info'),
    procSelect: document.getElementById('proc-select'),
    moduleSelect: document.getElementById('module-select'),
    moduleCount: document.getElementById('module-count'),
    moduleSearch: document.getElementById('module-search'),
    moduleList: document.getElementById('module-list'),
    selectedModuleSummary: document.getElementById('selected-module-summary'),
    symbolStatus: document.getElementById('symbol-status'),
    symbolKind: document.getElementById('symbol-kind'),
    symbolQuery: document.getElementById('symbol-query'),
    symbolResults: document.getElementById('symbol-results'),
    btnLoadSymbols: document.getElementById('btn-load-symbols'),
    functionSearchQuery: document.getElementById('function-search-query'),
    btnSearchFunctions: document.getElementById('btn-search-functions'),
    aslrMode: document.getElementById('aslr-mode'),
    aslrValue: document.getElementById('aslr-value'),
    btnResolveAslr: document.getElementById('btn-resolve-aslr'),
    aslrResult: document.getElementById('aslr-result'),
    labStatus: document.getElementById('lab-status'),
    snippetTemplate: document.getElementById('snippet-template'),
    labEditor: document.getElementById('lab-editor'),
    labOutput: document.getElementById('lab-output'),
    labErrors: document.getElementById('lab-errors'),
    rpcMethod: document.getElementById('rpc-method'),
    rpcArgs: document.getElementById('rpc-args'),
    btnInsertTemplate: document.getElementById('btn-insert-template'),
    btnLoadLabScript: document.getElementById('btn-load-lab-script'),
    btnUnloadLabScript: document.getElementById('btn-unload-lab-script'),
    btnCallRpc: document.getElementById('btn-call-rpc'),
    btnClearLabOutput: document.getElementById('btn-clear-lab-output'),
    traceStatus: document.getElementById('trace-status'),
    traceMode: document.getElementById('trace-mode'),
    traceModule: document.getElementById('trace-module'),
    traceSymbol: document.getElementById('trace-symbol'),
    traceAddress: document.getElementById('trace-address'),
    traceFilter: document.getElementById('trace-filter'),
    traceMaxHooks: document.getElementById('trace-max-hooks'),
    traceBacktrace: document.getElementById('trace-backtrace'),
    traceTimeline: document.getElementById('trace-timeline'),
    timelineCount: document.getElementById('timeline-count'),
    btnStartTrace: document.getElementById('btn-start-trace'),
    btnStopTrace: document.getElementById('btn-stop-trace'),
    btnExportTrace: document.getElementById('btn-export-trace'),
    btnClearTrace: document.getElementById('btn-clear-trace'),
    cdpHost: document.getElementById('cdp-host'),
    cdpPort: document.getElementById('cdp-port'),
    btnCdpList: document.getElementById('btn-cdp-list'),
    btnChromeLaunch: document.getElementById('btn-chrome-launch'),
    chromeBinary: document.getElementById('chrome-binary'),
    chromeTempProfile: document.getElementById('chrome-temp-profile'),
    cdpTargetSelect: document.getElementById('cdp-target-select'),
    cdpJs: document.getElementById('cdp-js'),
    cdpAwaitPromise: document.getElementById('cdp-await-promise'),
    btnCdpEval: document.getElementById('btn-cdp-eval'),
    cdpHtml: document.getElementById('cdp-html'),
    btnCdpHtml: document.getElementById('btn-cdp-html'),
    btnCdpClear: document.getElementById('btn-cdp-clear'),
    cdpOutput: document.getElementById('cdp-output'),
    cdpStatus: document.getElementById('cdp-status'),
    rangeCount: document.getElementById('range-count'),
    rangeSearch: document.getElementById('range-search'),
    rangeProtection: document.getElementById('range-protection'),
    selectedRange: document.getElementById('selected-range'),
    rangeList: document.getElementById('range-list'),
    memAddress: document.getElementById('mem-address'),
    memOffset: document.getElementById('mem-offset'),
    memSize: document.getElementById('mem-size'),
    readContext: document.getElementById('read-context'),
    selectionSummary: document.getElementById('selection-summary'),
    v8CurrentTarget: document.getElementById('v8-current-target'),
    v8ProfileSelect: document.getElementById('v8-profile-select'),
    v8ProfileInfo: document.getElementById('v8-profile-info'),
    v8CageBase: document.getElementById('v8-cage-base'),
    v8LeakInput: document.getElementById('v8-leak-input'),
    leakCandidates: document.getElementById('leak-candidates'),
    primitiveScore: document.getElementById('primitive-score'),
    primitiveScoreStrip: document.getElementById('primitive-score-strip'),
    primitiveAutoStatus: document.getElementById('primitive-auto-status'),
    primitiveMarkerMode: document.getElementById('primitive-marker-mode'),
    primitiveMarkerQuery: document.getElementById('primitive-marker-query'),
    primitiveScope: document.getElementById('primitive-scope'),
    primitiveMaxBytes: document.getElementById('primitive-max-bytes'),
    primitiveLeakInput: document.getElementById('primitive-leak-input'),
    primitiveLeakList: document.getElementById('primitive-leak-list'),
    primitiveChecklist: document.getElementById('primitive-checklist'),
    primitiveCandidateCount: document.getElementById('primitive-candidate-count'),
    primitiveCandidateList: document.getElementById('primitive-candidate-list'),
    primitiveProofStatus: document.getElementById('primitive-proof-status'),
    primitiveSelected: document.getElementById('primitive-selected'),
    primitiveProofList: document.getElementById('primitive-proof-list'),
    primitiveIntelOutput: document.getElementById('primitive-intel-output'),
    primitiveNotebook: document.getElementById('primitive-notebook'),
    safeWritePattern: document.getElementById('safe-write-pattern'),
    btnGenerateMarker: document.getElementById('btn-generate-marker'),
    btnScanBefore: document.getElementById('btn-scan-before'),
    btnArmTrigger: document.getElementById('btn-arm-trigger'),
    btnScanAfter: document.getElementById('btn-scan-after'),
    btnDetectV8: document.getElementById('btn-detect-v8'),
    btnClassifyObject: document.getElementById('btn-classify-object'),
    btnPrimitiveScan: document.getElementById('btn-primitive-scan'),
    btnAddLeak: document.getElementById('btn-add-leak'),
    btnUseCurrentLeak: document.getElementById('btn-use-current-leak'),
    btnValidateCandidateRead: document.getElementById('btn-validate-candidate-read'),
    btnAnalyzeCandidateV8: document.getElementById('btn-analyze-candidate-v8'),
    btnBookmarkCandidate: document.getElementById('btn-bookmark-candidate'),
    btnSafeWriteValidate: document.getElementById('btn-safe-write-validate'),
    btnExportPrimitiveProof: document.getElementById('btn-export-primitive-proof'),
    btnExportNotebookMd: document.getElementById('btn-export-notebook-md'),
    btnExportNotebookHtml: document.getElementById('btn-export-notebook-html'),
    v8Graph: document.getElementById('v8-graph'),
    hexView: document.getElementById('hex-view'),
    v8View: document.getElementById('v8-view'),
    logView: document.getElementById('log-view'),
    btnRefreshProcs: document.getElementById('btn-refresh-procs'),
    btnAttach: document.getElementById('btn-attach'),
    btnRefreshRanges: document.getElementById('btn-refresh-ranges'),
    btnUseRangeStart: document.getElementById('btn-use-range-start'),
    btnPrevChunk: document.getElementById('btn-prev-chunk'),
    btnNextChunk: document.getElementById('btn-next-chunk'),
    btnReadMem: document.getElementById('btn-read-mem'),
    btnAnalyzeV8: document.getElementById('btn-analyze-v8'),
    btnV8AnalyzeCurrent: document.getElementById('btn-v8-analyze-current'),
    btnV8InferCage: document.getElementById('btn-v8-infer-cage'),
    btnImportLeak: document.getElementById('btn-import-leak'),
    btnClearV8Graph: document.getElementById('btn-clear-v8-graph'),
    btnCopyAddress: document.getElementById('btn-copy-address'),
    btnCopyBytes: document.getElementById('btn-copy-bytes'),
    btnCopyJs: document.getElementById('btn-copy-js'),
    btnCopyPython: document.getElementById('btn-copy-python'),
    searchStatus: document.getElementById('search-status'),
    searchMode: document.getElementById('search-mode'),
    searchQuery: document.getElementById('search-query'),
    searchSize: document.getElementById('search-size'),
    searchResults: document.getElementById('search-results'),
    btnSearchMemory: document.getElementById('btn-search-memory'),
    snapshotStatus: document.getElementById('snapshot-status'),
    snapshotA: document.getElementById('snapshot-a'),
    snapshotB: document.getElementById('snapshot-b'),
    diffView: document.getElementById('diff-view'),
    btnSnapshotA: document.getElementById('btn-snapshot-a'),
    btnSnapshotB: document.getElementById('btn-snapshot-b'),
    btnDiffSnapshots: document.getElementById('btn-diff-snapshots'),
    historyCount: document.getElementById('history-count'),
    historyList: document.getElementById('history-list'),
    workspaceStatus: document.getElementById('workspace-status'),
    workspaceName: document.getElementById('workspace-name'),
    runCompareOutput: document.getElementById('run-compare-output'),
    bookmarkCount: document.getElementById('bookmark-count'),
    bookmarkKind: document.getElementById('bookmark-kind'),
    bookmarkNote: document.getElementById('bookmark-note'),
    bookmarkList: document.getElementById('bookmark-list'),
    btnCommandPalette: document.getElementById('btn-command-palette'),
    btnSaveWorkspace: document.getElementById('btn-save-workspace'),
    btnLoadWorkspace: document.getElementById('btn-load-workspace'),
    btnCaptureRun: document.getElementById('btn-capture-run'),
    btnCompareRuns: document.getElementById('btn-compare-runs'),
    btnExportMarkdown: document.getElementById('btn-export-markdown'),
    btnExportHtml: document.getElementById('btn-export-html'),
    btnAddBookmark: document.getElementById('btn-add-bookmark'),
    btnClearLog: document.getElementById('btn-clear-log')
};

const SNIPPET_TEMPLATES = {
    readPointer: `// Read pointer / bytes from an address.
rpc.exports = {
  readPointer(address) {
    const p = ptr(address);
    return {
      address: p.toString(),
      pointer: p.readPointer().toString(),
      u32: p.readU32()
    };
  }
};
`,
    hookFunction: `// Hook one exported function.
const target = Module.findExportByName(null, 'malloc');
if (target === null) {
  throw new Error('Export not found');
}

Interceptor.attach(target, {
  onEnter(args) {
    send({ type: 'enter', name: 'malloc', size: args[0].toString() });
  },
  onLeave(retval) {
    send({ type: 'leave', name: 'malloc', retval: retval.toString() });
  }
});

rpc.exports = {
  status() {
    return { hooked: target.toString() };
  }
};
`,
    traceCalls: `// Trace calls for all matching exports in a module.
const moduleName = 'libc.so';
const filter = 'malloc';
const mod = Process.getModuleByName(moduleName);

mod.enumerateExports()
  .filter(e => e.type === 'function' && e.name.indexOf(filter) !== -1)
  .slice(0, 16)
  .forEach(e => {
    Interceptor.attach(e.address, {
      onEnter(args) {
        send({ type: 'call', name: e.name, address: e.address.toString(), arg0: args[0].toString() });
      }
    });
  });
`,
    dumpObject: `// Dump a V8/object-like area as 32-bit slots.
rpc.exports = {
  dumpObject(address, slots) {
    const base = ptr(address);
    const count = slots || 16;
    const out = [];
    for (let i = 0; i < count; i++) {
      const offset = i * 4;
      out.push({
        offset,
        address: base.add(offset).toString(),
        value: '0x' + base.add(offset).readU32().toString(16).padStart(8, '0')
      });
    }
    return out;
  }
};
`
};

function send(action, payload = {}) {
    if (ws.readyState !== WebSocket.OPEN) {
        log('WebSocket is not connected.', 'error');
        notify('WebSocket is not connected.', 'error');
        return false;
    }
    ws.send(JSON.stringify({ action, ...payload }));
    return true;
}

function log(message, type = 'info') {
    const row = document.createElement('div');
    row.className = `log-entry ${type}`;
    row.textContent = `[${new Date().toLocaleTimeString()}] ${message}`;
    el.logView.appendChild(row);
    el.logView.scrollTop = el.logView.scrollHeight;
}

function notify(message, type = 'info', timeout = 3200) {
    if (!el.toastRegion) {
        return;
    }

    const toast = document.createElement('button');
    toast.type = 'button';
    toast.className = `toast toast-${type}`;
    toast.textContent = message;
    toast.setAttribute('aria-label', message);
    toast.addEventListener('click', () => toast.remove());
    el.toastRegion.prepend(toast);

    Array.from(el.toastRegion.children).slice(4).forEach((node) => node.remove());

    window.setTimeout(() => {
        toast.classList.add('leaving');
        window.setTimeout(() => toast.remove(), 180);
    }, timeout);
}

function parseHex(value) {
    if (typeof value !== 'string' || !/^0x[0-9a-fA-F]+$/.test(value.trim())) {
        return null;
    }
    try {
        return BigInt(value.trim());
    } catch (error) {
        return null;
    }
}

function formatAddress(value) {
    const parsed = typeof value === 'bigint' ? value : parseHex(value);
    return parsed === null ? '' : `0x${parsed.toString(16)}`;
}

function formatBytes(size) {
    if (!Number.isFinite(size)) {
        return '0 B';
    }
    if (size >= 1024 * 1024 * 1024) {
        return `${(size / (1024 * 1024 * 1024)).toFixed(2)} GB`;
    }
    if (size >= 1024 * 1024) {
        return `${(size / (1024 * 1024)).toFixed(2)} MB`;
    }
    if (size >= 1024) {
        return `${(size / 1024).toFixed(1)} KB`;
    }
    return `${size} B`;
}

function offsetHex(offset) {
    if (offset === null || offset === undefined || Number.isNaN(Number(offset))) {
        return '';
    }
    return `0x${Number(offset).toString(16)}`;
}

function shortPath(path) {
    if (!path) {
        return 'anonymous';
    }
    const parts = path.split(/[\\/]/);
    return parts[parts.length - 1] || path;
}

function clearNode(node) {
    while (node.firstChild) {
        node.removeChild(node.firstChild);
    }
}

function readJsonStorage(key, fallback) {
    try {
        const raw = localStorage.getItem(key);
        return raw ? JSON.parse(raw) : fallback;
    } catch (error) {
        return fallback;
    }
}

function writeJsonStorage(key, value) {
    try {
        localStorage.setItem(key, JSON.stringify(value));
    } catch (error) {
        log('Local storage write failed.', 'error');
    }
}

function writeTextStorage(key, value) {
    try {
        localStorage.setItem(key, value);
    } catch (error) {
        log('Local storage write failed.', 'error');
    }
}

function setStatus(text, className) {
    el.statusBar.textContent = text;
    el.statusBar.className = `status ${className}`;
}

function selectedProcessName() {
    const fromState = state.processes.find((item) => item.pid === state.pid);
    if (fromState && fromState.name) {
        return fromState.name;
    }
    const fromSelect = selectedProcessFromSelect();
    if (fromSelect && fromSelect.name) {
        return fromSelect.name;
    }
    return state.pid ? `pid-${state.pid}` : 'detached';
}

function selectedProcessFromSelect() {
    const pid = parseInt(el.procSelect.value, 10);
    return state.processes.find((process) => process.pid === pid) || null;
}

function processOptionLabel(process) {
    const tag = process.isRenderer ? '[RENDERER] ' : '';
    const role = process.roleLabel || process.role || 'Process';
    const detail = process.detail ? ` — ${process.detail}` : '';
    return `${tag}${process.pid} · ${process.name} · ${role}${detail}`;
}

function renderProcessSelectionHint() {
    if (state.attached && state.processInfo) {
        return;
    }

    const selected = selectedProcessFromSelect();
    const rendererCount = state.processes.filter((process) => process.isRenderer).length;
    el.processInfo.title = '';

    if (!selected) {
        el.processInfo.textContent = rendererCount
            ? `${rendererCount} renderer process${rendererCount > 1 ? 'es' : ''} found - choose a Renderer entry`
            : 'Select a browser process';
        return;
    }

    const role = selected.roleLabel || selected.role || 'Process';
    const detail = selected.detail ? ` - ${selected.detail}` : '';
    el.processInfo.textContent = selected.isRenderer
        ? `Renderer target: ${role}${detail}`
        : `Selected ${role}${detail}`;
    el.processInfo.title = selected.cmdlinePreview || '';
}

function slug(value) {
    return String(value || 'unknown').toLowerCase().replace(/[^a-z0-9_.-]+/g, '-').replace(/^-|-$/g, '') || 'unknown';
}

function targetIdentity() {
    const info = state.processInfo || {};
    const name = selectedProcessName();
    const arch = info.arch || 'unknown-arch';
    const platform = info.platform || 'unknown-platform';
    const pointerSize = info.pointerSize ? `${info.pointerSize * 8}` : 'unknown-ptr';
    return {
        name,
        arch,
        platform,
        pointerSize,
        label: `${name} / ${platform} / ${arch} / ${pointerSize}-bit`,
        key: slug(`${name}-${platform}-${arch}-${pointerSize}`)
    };
}

function workspaceStorageKey() {
    return `kittyV8.workspace.${targetIdentity().key}`;
}

function normalizeAddress(address) {
    return formatAddress(address || '').toLowerCase();
}

function noteForAddress(address) {
    const key = normalizeAddress(address);
    return key ? state.addressNotes[key] || '' : '';
}

function setAddressNote(address, note) {
    const key = normalizeAddress(address);
    if (!key) {
        return;
    }
    if (note) {
        state.addressNotes[key] = note;
    } else {
        delete state.addressNotes[key];
    }
    state.history.forEach((entry) => {
        if (normalizeAddress(entry.address) === key) {
            entry.note = note;
        }
    });
    state.bookmarks.forEach((bookmark) => {
        if (normalizeAddress(bookmark.address) === key && !bookmark.note) {
            bookmark.note = note;
        }
    });
    scheduleWorkspaceSave();
}

function renderProStatus() {
    const info = state.processInfo || {};
    el.statusPid.textContent = state.pid ? `PID ${state.pid}` : 'PID -';
    el.statusArch.textContent = info.arch ? `Arch ${info.arch}` : 'Arch -';
    el.statusPointer.textContent = info.pointerSize ? `Ptr ${info.pointerSize * 8}` : 'Ptr -';
    if (state.selectedRange) {
        el.statusRange.textContent = `${state.selectedRange.protection} ${state.selectedRange.base} - ${state.selectedRange.end}`;
    } else {
        el.statusRange.textContent = 'Range -';
    }
}

function loadUiPreferences() {
    document.body.classList.add('dense');

    const layouts = readJsonStorage(STORAGE_KEYS.layouts, {});
    Object.entries(LAYOUT_VARS).forEach(([name, cssVar]) => {
        if (layouts[name]) {
            document.documentElement.style.setProperty(cssVar, layouts[name]);
        }
    });
}

function persistLayout(layoutName, value) {
    const layouts = readJsonStorage(STORAGE_KEYS.layouts, {});
    layouts[layoutName] = value;
    writeJsonStorage(STORAGE_KEYS.layouts, layouts);
}

function initResizableLayouts() {
    el.resizeHandles.forEach((handle) => {
        const layoutName = handle.dataset.layout;
        const cssVar = LAYOUT_VARS[layoutName];
        if (!cssVar) {
            return;
        }

        const resizeTo = (clientX) => {
            const container = handle.parentElement.getBoundingClientRect();
            const width = Math.max(260, Math.min(clientX - container.left, container.width - 320));
            const value = `${Math.round(width)}px`;
            document.documentElement.style.setProperty(cssVar, value);
            persistLayout(layoutName, value);
        };

        handle.addEventListener('pointerdown', (event) => {
            event.preventDefault();
            handle.classList.add('dragging');
            handle.setPointerCapture(event.pointerId);

            const onMove = (moveEvent) => resizeTo(moveEvent.clientX);
            const onUp = () => {
                handle.classList.remove('dragging');
                window.removeEventListener('pointermove', onMove);
                window.removeEventListener('pointerup', onUp);
            };

            window.addEventListener('pointermove', onMove);
            window.addEventListener('pointerup', onUp);
        });

        handle.addEventListener('keydown', (event) => {
            if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') {
                return;
            }
            const rect = handle.getBoundingClientRect();
            resizeTo(rect.left + (event.key === 'ArrowRight' ? 28 : -28));
        });
    });
}

function switchTab(tabName) {
    state.activeTab = tabName;
    writeTextStorage(STORAGE_KEYS.activeTab, tabName);

    el.tabButtons.forEach((button) => {
        const active = button.dataset.tab === tabName;
        button.classList.toggle('active', active);
        button.setAttribute('aria-selected', active ? 'true' : 'false');
    });

    el.tabPanels.forEach((panel) => {
        panel.classList.toggle('active', panel.dataset.panel === tabName);
    });
}

function copyText(text, label) {
    if (!text) {
        log(`Nothing to copy for ${label}.`, 'error');
        notify(`Nothing to copy for ${label}.`, 'error');
        return;
    }

    if (navigator.clipboard && window.isSecureContext) {
        navigator.clipboard.writeText(text)
            .then(() => {
                log(`Copied ${label}.`, 'success');
                notify(`Copied ${label}.`, 'success');
            })
            .catch(() => fallbackCopyText(text, label));
        return;
    }

    fallbackCopyText(text, label);
}

function fallbackCopyText(text, label) {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', 'readonly');
    area.style.position = 'fixed';
    area.style.left = '-9999px';
    document.body.appendChild(area);
    area.select();
    try {
        document.execCommand('copy');
        log(`Copied ${label}.`, 'success');
        notify(`Copied ${label}.`, 'success');
    } catch (error) {
        log(`Copy failed for ${label}.`, 'error');
        notify(`Copy failed for ${label}.`, 'error');
    } finally {
        document.body.removeChild(area);
    }
}

function rangeContains(range, address) {
    const pointer = parseHex(address);
    const start = parseHex(range.base);
    const end = parseHex(range.end);
    return pointer !== null && start !== null && end !== null && pointer >= start && pointer < end;
}

function rangeTags(range) {
    if (Array.isArray(range.tags) && range.tags.length) {
        return range.tags;
    }

    const tags = [];
    if (range.protection.includes('r')) tags.push('readable');
    if (range.protection.includes('w')) tags.push('writable');
    if (range.protection.includes('x')) tags.push('executable');
    if (range.protection === 'rwx') tags.push('rwx');
    tags.push(range.filePath ? 'module' : 'anonymous');
    if (!range.filePath && range.protection.includes('w')) tags.push('heap');
    if ((range.filePath || '').toLowerCase().includes('stack')) tags.push('stack');
    return tags;
}

function bytesFromHex(hex) {
    const bytes = [];
    for (let i = 0; i < hex.length; i += 2) {
        bytes.push(parseInt(hex.substring(i, i + 2), 16));
    }
    return bytes;
}

function currentReadSize() {
    return parseInt(el.memSize.value, 10) || 256;
}

function inferCageBaseFromAddress(address) {
    const parsed = parseHex(address);
    if (parsed === null) {
        return '';
    }
    return formatAddress(parsed & 0xffffffff00000000n);
}

function filteredRanges() {
    const query = el.rangeSearch.value.trim().toLowerCase();
    const protection = el.rangeProtection.value;

    return state.ranges.filter((range) => {
        const matchesProtection = protection === 'all' || range.protection === protection;
        const haystack = [
            range.base,
            range.end,
            range.protection,
            range.fileName,
            range.filePath
        ].join(' ').toLowerCase();
        return matchesProtection && (!query || haystack.includes(query));
    });
}

function renderProcesses(processes) {
    const previousValue = el.procSelect.value;
    clearNode(el.procSelect);

    const empty = document.createElement('option');
    empty.value = '';
    empty.textContent = processes.length ? 'Select a browser process...' : 'No browser process found';
    el.procSelect.appendChild(empty);

    const appendProcess = (parent, process) => {
        const option = document.createElement('option');
        option.value = String(process.pid);
        option.textContent = processOptionLabel(process);
        option.title = process.cmdlinePreview || '';
        option.dataset.role = process.role || '';
        option.dataset.renderer = process.isRenderer ? '1' : '0';
        parent.appendChild(option);
    };

    const groups = [
        ['renderer', 'Renderer — page JS / V8'],
        ['browser', 'Browser (main)'],
        ['gpu-process', 'GPU process'],
        ['utility', 'Utility processes'],
        ['zygote', 'Zygote processes']
    ];
    const groupedRoles = new Set(groups.map(([role]) => role));

    groups.forEach(([role, label]) => {
        const items = processes.filter((process) => process.role === role);
        if (!items.length) {
            return;
        }

        const group = document.createElement('optgroup');
        group.label = `${label} (${items.length})`;
        items.forEach((process) => appendProcess(group, process));
        el.procSelect.appendChild(group);
    });

    const otherProcesses = processes.filter((process) => !groupedRoles.has(process.role));
    if (otherProcesses.length) {
        const group = document.createElement('optgroup');
        group.label = `Other browser-like processes (${otherProcesses.length})`;
        otherProcesses.forEach((process) => appendProcess(group, process));
        el.procSelect.appendChild(group);
    }

    if (processes.some((process) => String(process.pid) === previousValue)) {
        el.procSelect.value = previousValue;
    } else if (processes.filter((process) => process.isRenderer).length === 1) {
        el.procSelect.value = String(processes.find((process) => process.isRenderer).pid);
    }

    renderProcessSelectionHint();
    updateActionState();
}

function renderProcessInfo() {
    if (!state.processInfo) {
        el.targetSummary.textContent = 'No target';
        renderProcessSelectionHint();
        renderProStatus();
        return;
    }

    const info = state.processInfo;
    el.targetSummary.textContent = `PID ${state.pid}`;
    el.processInfo.textContent = `${info.platform} / ${info.arch} / ${info.pointerSize * 8}-bit pointers`;
    el.processInfo.title = '';
    renderProStatus();

    const key = workspaceStorageKey();
    if (state.workspaceKey !== key) {
        state.workspaceKey = key;
        loadWorkspaceForTarget(true);
    }
}

function renderModules() {
    clearNode(el.moduleSelect);

    if (!state.modules.length) {
        const option = document.createElement('option');
        option.value = '';
        option.textContent = 'Modules appear after attach';
        el.moduleSelect.appendChild(option);
        el.moduleSelect.disabled = true;
        renderModuleList();
        return;
    }

    const empty = document.createElement('option');
    empty.value = '';
    empty.textContent = 'Select module base...';
    el.moduleSelect.appendChild(empty);

    state.modules.forEach((module) => {
        const option = document.createElement('option');
        option.value = module.base;
        option.textContent = `${module.name} @ ${module.base} (${formatBytes(module.size)})`;
        option.dataset.path = module.path || '';
        el.moduleSelect.appendChild(option);
    });

    el.moduleSelect.disabled = false;
    renderModuleList();
    renderSelectedModule();
}

function filteredModules() {
    const query = el.moduleSearch.value.trim().toLowerCase();

    return state.modules.filter((module) => {
        const haystack = [
            module.name,
            module.base,
            module.end,
            module.path
        ].join(' ').toLowerCase();
        return !query || haystack.includes(query);
    });
}

function renderModuleList() {
    const modules = filteredModules();
    el.moduleCount.textContent = `${modules.length} / ${state.modules.length} modules`;
    clearNode(el.moduleList);

    if (!modules.length) {
        const placeholder = document.createElement('div');
        placeholder.className = 'placeholder';
        placeholder.textContent = state.modules.length ? 'No modules match the current filter.' : 'Attach to a process to load modules.';
        el.moduleList.appendChild(placeholder);
        return;
    }

    modules.forEach((module) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'module-row-item';
        if (state.selectedModule && state.selectedModule.name === module.name) {
            button.classList.add('active');
        }

        const name = document.createElement('span');
        name.className = 'module-name';
        name.textContent = module.name;

        const base = document.createElement('span');
        base.className = 'module-base';
        base.textContent = `${module.base} - ${module.end}  ${protectionsText(module)}`;

        const meta = document.createElement('span');
        meta.className = 'module-meta';
        meta.textContent = `${formatBytes(module.size)}  ${module.path || 'anonymous'}`;

        button.append(name, base, meta);
        button.addEventListener('click', () => selectModule(module, false));

        el.moduleList.appendChild(button);
    });
}

function protectionsText(module) {
    if (!Array.isArray(module.protections) || !module.protections.length) {
        return '';
    }
    return `[${module.protections.join(', ')}]`;
}

function selectModule(module, jumpToMemory) {
    state.selectedModule = module || null;
    renderSelectedModule();
    renderModuleList();
    updateActionState();

    if (!module) {
        return;
    }

    el.memAddress.value = formatAddress(module.base);
    el.memOffset.value = '0x0';
    syncSelectedRangeFromAddress();

    if (jumpToMemory) {
        switchTab('inspect');
        readCurrentAddress();
    } else {
        loadModuleSymbols();
    }
}

function renderSelectedModule() {
    clearNode(el.selectedModuleSummary);

    if (!state.selectedModule) {
        const empty = document.createElement('span');
        empty.textContent = 'No module selected';
        el.selectedModuleSummary.appendChild(empty);
        el.symbolStatus.textContent = 'Select a module';
        return;
    }

    const module = state.selectedModule;
    const title = document.createElement('strong');
    title.textContent = `${module.name} @ ${module.base}`;

    const details = document.createElement('span');
    details.textContent = `${formatBytes(module.size)} / ${protectionsText(module)} / ${module.path || 'anonymous'}`;

    el.selectedModuleSummary.append(title, details);
    el.symbolStatus.textContent = `${module.name}`;
}

function preferredRange() {
    const interesting = /(chrome|chromium|v8|blink|node|electron)/i;
    return state.ranges.find((range) => range.fileName && interesting.test(`${range.fileName} ${range.filePath}`))
        || state.ranges.find((range) => range.protection === 'rw-' && !range.fileName)
        || state.ranges.find((range) => range.protection.startsWith('r'))
        || null;
}

function selectRange(range, updateAddress = true) {
    state.selectedRange = range || null;

    if (range && updateAddress) {
        el.memAddress.value = formatAddress(range.base);
        el.memOffset.value = '0x0';
    }

    renderSelectedRange();
    renderRanges();
    renderSelectionSummary();
    renderV8TargetSummary();
    updateActionState();
    renderProStatus();
}

function renderSelectedRange() {
    clearNode(el.selectedRange);

    if (!state.selectedRange) {
        const span = document.createElement('span');
        span.textContent = 'No range selected';
        el.selectedRange.appendChild(span);
        renderProStatus();
        return;
    }

    const range = state.selectedRange;
    const title = document.createElement('strong');
    title.textContent = `${range.base} - ${range.end}`;

    const details = document.createElement('span');
    details.textContent = `${range.protection} / ${formatBytes(range.size)} / ${shortPath(range.filePath)}`;

    el.selectedRange.append(title, details);
    renderProStatus();
}

function renderRanges() {
    const ranges = filteredRanges();
    el.rangeCount.textContent = `${ranges.length} / ${state.ranges.length} ranges`;
    clearNode(el.rangeList);

    if (!ranges.length) {
        const placeholder = document.createElement('div');
        placeholder.className = 'placeholder';
        placeholder.textContent = state.ranges.length ? 'No ranges match the current filter.' : 'Attach to a process to load readable ranges.';
        el.rangeList.appendChild(placeholder);
        return;
    }

    ranges.forEach((range) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'range-row';
        if (state.selectedRange && range.base === state.selectedRange.base && range.end === state.selectedRange.end) {
            button.classList.add('active');
        }

        const main = document.createElement('span');
        main.className = 'range-main';
        main.textContent = `${range.base} - ${range.end}`;

        const meta = document.createElement('span');
        meta.className = 'range-meta';
        meta.textContent = `${range.protection}  ${formatBytes(range.size)}  ${shortPath(range.filePath)}`;

        const badges = document.createElement('span');
        badges.className = 'range-tags';
        rangeTags(range).forEach((tag) => {
            const badge = document.createElement('span');
            badge.className = `range-tag tag-${tag}`;
            badge.textContent = tag;
            badges.appendChild(badge);
        });

        button.append(main, meta, badges);
        button.addEventListener('click', () => selectRange(range, true));
        el.rangeList.appendChild(button);
    });
}

function updateActionState() {
    const attached = state.attached;
    el.btnAttach.disabled = attached || !el.procSelect.value;
    el.btnRefreshRanges.disabled = !attached || state.snapshotPending;
    el.btnUseRangeStart.disabled = !attached || !state.selectedRange;
    el.btnPrevChunk.disabled = !attached;
    el.btnNextChunk.disabled = !attached;
    el.btnReadMem.disabled = !attached;
    el.btnAnalyzeV8.disabled = !attached;
    el.btnV8AnalyzeCurrent.disabled = !attached;
    el.btnV8InferCage.disabled = !addressWithOffset();
    el.btnImportLeak.disabled = !attached;
    el.btnSearchMemory.disabled = !attached;
    el.btnCopyAddress.disabled = !attached || !addressWithOffset();
    el.btnCopyBytes.disabled = !state.currentRead;
    el.btnCopyJs.disabled = !state.currentRead;
    el.btnCopyPython.disabled = !state.currentRead;
    el.btnSnapshotA.disabled = !state.currentRead;
    el.btnSnapshotB.disabled = !state.currentRead;
    el.btnDiffSnapshots.disabled = !state.snapshots.a || !state.snapshots.b;
    el.btnLoadSymbols.disabled = !attached || !state.selectedModule;
    el.btnSearchFunctions.disabled = !attached;
    el.btnResolveAslr.disabled = !attached || !state.selectedModule;
    el.btnLoadLabScript.disabled = !attached;
    el.btnUnloadLabScript.disabled = !attached || !state.labLoaded;
    el.btnCallRpc.disabled = !attached || !state.labLoaded;
    el.btnStartTrace.disabled = !attached;
    el.btnStopTrace.disabled = !attached || !state.traceRunning;
    el.btnCaptureRun.disabled = !attached || !state.modules.length;
    el.btnCompareRuns.disabled = state.runs.length < 2;
    el.btnAddBookmark.disabled = !addressWithOffset();
    el.btnPrimitiveScan.disabled = !attached || !el.primitiveMarkerQuery.value.trim();
    el.btnAddLeak.disabled = !el.primitiveLeakInput.value.trim();
    el.btnUseCurrentLeak.disabled = !addressWithOffset();
    el.btnValidateCandidateRead.disabled = !attached || !primitiveSelectedCandidate();
    el.btnAnalyzeCandidateV8.disabled = !attached || !primitiveSelectedCandidate();
    el.btnBookmarkCandidate.disabled = !primitiveSelectedCandidate();
    const hasPrimitiveMarker = Boolean(el.primitiveMarkerQuery.value.trim());
    el.btnScanBefore.disabled = !attached || !hasPrimitiveMarker;
    el.btnArmTrigger.disabled = !attached || !hasPrimitiveMarker;
    el.btnScanAfter.disabled = !attached || !hasPrimitiveMarker || !state.primitiveAuto.armed;
    el.btnDetectV8.disabled = !attached;
    el.btnClassifyObject.disabled = !attached || !primitiveSelectedCandidate();
    el.btnSafeWriteValidate.disabled = !attached || !primitiveSelectedCandidate() || !el.safeWritePattern.value.trim();
}

function syncSelectedRangeFromAddress() {
    const address = el.memAddress.value.trim();
    const match = state.ranges.find((range) => rangeContains(range, address));
    if (match && (!state.selectedRange || state.selectedRange.base !== match.base || state.selectedRange.end !== match.end)) {
        state.selectedRange = match;
        renderSelectedRange();
        renderRanges();
    }
    renderSelectionSummary();
    renderV8TargetSummary();
    renderProStatus();
}

function addressWithOffset() {
    const base = parseHex(el.memAddress.value.trim());
    const offset = parseHex(el.memOffset.value.trim() || '0x0');

    if (base === null) {
        return null;
    }

    return formatAddress(base + (offset || 0n));
}

function clampSizeForSelectedRange(address, requestedSize) {
    if (!state.selectedRange || !rangeContains(state.selectedRange, address)) {
        return requestedSize;
    }

    const current = parseHex(address);
    const end = parseHex(state.selectedRange.end);
    if (current === null || end === null || current >= end) {
        return requestedSize;
    }

    const available = Number(end - current);
    return Math.max(1, Math.min(requestedSize, available));
}

function validateReadableRequest(address, requestedSize) {
    const matchingRange = state.ranges.find((range) => rangeContains(range, address));
    if (!matchingRange) {
        log(`Invalid address ${address}: not inside a readable range.`, 'error');
        return null;
    }

    const current = parseHex(address);
    const end = parseHex(matchingRange.end);
    if (current === null || end === null || current >= end) {
        log(`Invalid address ${address}: outside readable range.`, 'error');
        return null;
    }

    const available = Number(end - current);
    if (available <= 0) {
        log(`Invalid address ${address}: no readable bytes remain in range.`, 'error');
        return null;
    }

    return {
        range: matchingRange,
        size: Math.max(1, Math.min(requestedSize, available))
    };
}

function readCurrentAddress() {
    const address = addressWithOffset();
    const requestedSize = currentReadSize();

    if (!address) {
        log('Select a range or enter a valid hexadecimal address.', 'error');
        return;
    }

    syncSelectedRangeFromAddress();
    const request = validateReadableRequest(address, requestedSize);
    if (!request) {
        return;
    }
    const size = request.size;
    send('read_memory', { address, size });
    log(`Reading ${size} bytes from ${address}...`);
}

function setSnapshotPending(active) {
    state.snapshotPending = Boolean(active);
    el.btnRefreshRanges.textContent = state.snapshotPending ? 'Snapshot...' : 'Snapshot';
    updateActionState();
}

function requestTargetSnapshot() {
    if (!state.attached) {
        log('Attach to a process before taking a snapshot.', 'error');
        notify('Attach to a process before taking a snapshot.', 'error');
        return;
    }

    setSnapshotPending(true);
    if (send('snapshot')) {
        notify('Snapshot requested...', 'info');
        log('Refreshing modules and readable ranges...');
    } else {
        setSnapshotPending(false);
    }
}

function analyzeCurrentAddress() {
    const address = addressWithOffset();
    if (!address) {
        log('Select a range or enter a valid hexadecimal address.', 'error');
        return;
    }

    syncSelectedRangeFromAddress();
    switchTab('v8');
    send('analyze_v8', {
        address,
        profile: el.v8ProfileSelect.value || 'generic-pointer-compression',
        cageBase: el.v8CageBase.value.trim() || undefined
    });
    log(`Analyzing V8 fields at ${address}...`);
}

function moveChunk(direction) {
    const address = parseHex(addressWithOffset());
    if (address === null) {
        log('Cannot move: invalid address.', 'error');
        return;
    }

    const size = BigInt(parseInt(el.memSize.value, 10) || 256);
    const next = direction === 'next' ? address + size : address - size;

    if (next < 0n) {
        return;
    }

    el.memAddress.value = formatAddress(next);
    el.memOffset.value = '0x0';
    syncSelectedRangeFromAddress();
    readCurrentAddress();
}

function renderReadContext(payload) {
    const parts = [`${payload.size} bytes @ ${payload.address}`];
    if (payload.range) {
        parts.push(payload.range.protection);
        parts.push(shortPath(payload.range.filePath));
    }
    if (payload.module) {
        parts.push(payload.module.name);
    }
    el.readContext.textContent = parts.filter(Boolean).join(' / ');
    renderSelectionSummary();
    renderV8TargetSummary();
}

function renderSelectionSummary() {
    clearNode(el.selectionSummary);

    const address = addressWithOffset();
    if (!address) {
        const empty = document.createElement('span');
        empty.textContent = 'No address selected';
        el.selectionSummary.appendChild(empty);
        return;
    }

    const primary = document.createElement('strong');
    primary.textContent = address;

    const details = document.createElement('span');
    if (state.selectedRange) {
        details.textContent = `${state.selectedRange.protection} / ${formatBytes(state.selectedRange.size)} / ${shortPath(state.selectedRange.filePath)}`;
    } else {
        details.textContent = 'No mapped readable range selected';
    }

    el.selectionSummary.append(primary, details);
}

function renderV8TargetSummary() {
    const address = addressWithOffset();
    if (!address) {
        el.v8CurrentTarget.textContent = 'No analysis target';
        return;
    }

    const rangeText = state.selectedRange
        ? `${state.selectedRange.protection} / ${shortPath(state.selectedRange.filePath)}`
        : 'manual address';
    el.v8CurrentTarget.textContent = `${address} / ${rangeText}`;
}

function renderV8Profiles() {
    clearNode(el.v8ProfileSelect);

    const profiles = state.v8Profiles.length
        ? state.v8Profiles
        : [{ id: 'generic-pointer-compression', name: 'Generic V8 pointer compression', description: '' }];

    profiles.forEach((profile) => {
        const option = document.createElement('option');
        option.value = profile.id;
        option.textContent = profile.name;
        el.v8ProfileSelect.appendChild(option);
    });

    renderV8ProfileInfo();
}

function renderV8ProfileInfo() {
    const profile = state.v8Profiles.find((item) => item.id === el.v8ProfileSelect.value);
    el.v8ProfileInfo.textContent = profile ? profile.description : 'Generic compressed fields';
}

function inferCurrentCageBase() {
    const address = addressWithOffset();
    if (!address) {
        log('Select an object address before inferring cage base.', 'error');
        return;
    }
    el.v8CageBase.value = inferCageBaseFromAddress(address);
    renderV8TargetSummary();
    log(`Inferred V8 cage base ${el.v8CageBase.value}.`, 'success');
}

function importLeakAddresses() {
    const text = el.v8LeakInput.value;
    const matches = Array.from(new Set((text.match(/0x[0-9a-fA-F]{6,16}/g) || []).map((item) => item.toLowerCase())));
    clearNode(el.leakCandidates);

    if (!matches.length) {
        const placeholder = document.createElement('div');
        placeholder.className = 'placeholder';
        placeholder.textContent = 'No hexadecimal addresses found.';
        el.leakCandidates.appendChild(placeholder);
        return;
    }

    matches.slice(0, 80).forEach((address) => {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'leak-row';
        row.textContent = address;
        row.addEventListener('click', () => {
            el.memAddress.value = address;
            el.memOffset.value = '0x0';
            syncSelectedRangeFromAddress();
            switchTab('v8');
            analyzeCurrentAddress();
        });
        el.leakCandidates.appendChild(row);
    });

    log(`Imported ${matches.length} address candidates.`, 'success');
}

function addV8GraphNode(payload) {
    const node = {
        address: payload.address,
        cageBase: payload.cageBase,
        profile: payload.profile ? payload.profile.name : '',
        fields: payload.fields || []
    };

    state.v8Graph = state.v8Graph.filter((item) => item.address !== node.address);
    state.v8Graph.unshift(node);
    state.v8Graph = state.v8Graph.slice(0, 30);
    renderV8Graph();
}

function renderV8Graph() {
    clearNode(el.v8Graph);

    if (!state.v8Graph.length) {
        const placeholder = document.createElement('div');
        placeholder.className = 'placeholder';
        placeholder.textContent = 'Analyze V8 objects to build a pointer graph.';
        el.v8Graph.appendChild(placeholder);
        return;
    }

    state.v8Graph.forEach((node) => {
        const card = document.createElement('div');
        card.className = 'graph-node';

        const title = document.createElement('button');
        title.type = 'button';
        title.className = 'graph-title';
        title.textContent = `${node.address} / ${node.profile}`;
        title.addEventListener('click', () => {
            el.memAddress.value = node.address;
            el.memOffset.value = '0x0';
            syncSelectedRangeFromAddress();
            analyzeCurrentAddress();
        });

        const edges = document.createElement('div');
        edges.className = 'graph-edges';
        node.fields
            .filter((field) => field.decompressed && field.decompressed.heapObjectAddress)
            .slice(0, 8)
            .forEach((field) => {
                const edge = document.createElement('button');
                edge.type = 'button';
                edge.className = 'graph-edge';
                edge.textContent = `${field.label} -> ${field.decompressed.heapObjectAddress}`;
                edge.addEventListener('click', () => followV8Address(field.decompressed.heapObjectAddress));
                edges.appendChild(edge);
            });

        card.append(title, edges);
        el.v8Graph.appendChild(card);
    });
}

function followV8Address(address) {
    if (!address) {
        return;
    }
    el.memAddress.value = address;
    el.memOffset.value = '0x0';
    syncSelectedRangeFromAddress();
    analyzeCurrentAddress();
}

function searchMemory() {
    const address = addressWithOffset();
    const query = el.searchQuery.value.trim();
    const requestedSize = parseInt(el.searchSize.value, 10) || 4096;

    if (!address) {
        log('Select a valid address before searching memory.', 'error');
        return;
    }
    if (!query) {
        log('Search query cannot be empty.', 'error');
        return;
    }

    syncSelectedRangeFromAddress();
    const request = validateReadableRequest(address, requestedSize);
    if (!request) {
        return;
    }

    el.searchStatus.textContent = `Searching ${formatBytes(request.size)} from ${address}`;
    clearNode(el.searchResults);
    const placeholder = document.createElement('div');
    placeholder.className = 'placeholder';
    placeholder.textContent = 'Searching...';
    el.searchResults.appendChild(placeholder);

    send('search_memory', {
        address,
        size: request.size,
        mode: el.searchMode.value,
        query,
        maxResults: 200
    });
    log(`Searching ${formatBytes(request.size)} from ${address} (${el.searchMode.value})...`);
}

function renderSearchResults(payload) {
    const results = payload.results || [];
    clearNode(el.searchResults);
    el.searchStatus.textContent = `${results.length} matches / pattern ${payload.pattern || payload.mode}`;

    if (!results.length) {
        const placeholder = document.createElement('div');
        placeholder.className = 'placeholder';
        placeholder.textContent = 'No matches.';
        el.searchResults.appendChild(placeholder);
        return;
    }

    results.forEach((result) => {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'search-row';

        const address = document.createElement('span');
        address.className = 'search-address';
        address.textContent = result.address;

        const meta = document.createElement('span');
        meta.className = 'search-meta';
        meta.textContent = `+0x${result.offset.toString(16)} / ${result.size} bytes`;

        const preview = document.createElement('span');
        preview.className = 'search-preview';
        preview.textContent = `${result.previewHex || ''}  ${result.previewAscii || ''}`;

        row.append(address, meta, preview);
        row.addEventListener('click', () => {
            el.memAddress.value = result.address;
            el.memOffset.value = '0x0';
            syncSelectedRangeFromAddress();
            switchTab('inspect');
            readCurrentAddress();
        });
        el.searchResults.appendChild(row);
    });
}

function copyCurrentAddress() {
    copyText(addressWithOffset(), 'address');
}

function copyCurrentBytes() {
    if (!state.currentRead) {
        log('No current read to copy.', 'error');
        notify('No current read to copy.', 'error');
        return;
    }
    copyText(state.currentRead.hex, 'bytes');
}

function jsSnippetForCurrentRead() {
    if (!state.currentRead) {
        return '';
    }
    return `const data = Memory.readByteArray(ptr('${state.currentRead.address}'), ${state.currentRead.size});`;
}

function pythonSnippetForCurrentRead() {
    if (!state.currentRead) {
        return '';
    }
    return [
        'script = session.create_script("""',
        'rpc.exports = {',
        `  read: function () { return Memory.readByteArray(ptr('${state.currentRead.address}'), ${state.currentRead.size}); }`,
        '};',
        '""")',
        'script.load()',
        'data = script.exports.read()'
    ].join('\n');
}

function cloneCurrentRead() {
    if (!state.currentRead) {
        return null;
    }
    return {
        address: state.currentRead.address,
        size: state.currentRead.size,
        hex: state.currentRead.hex,
        range: state.currentRead.range,
        module: state.currentRead.module,
        capturedAt: new Date().toLocaleTimeString()
    };
}

function captureSnapshot(slot) {
    const snapshot = cloneCurrentRead();
    if (!snapshot) {
        log('Read memory before capturing a snapshot.', 'error');
        notify('Read memory before capturing a snapshot.', 'error');
        return;
    }

    state.snapshots[slot] = snapshot;
    renderSnapshots();
    updateActionState();
    log(`Captured snapshot ${slot.toUpperCase()} at ${snapshot.address}.`, 'success');
    notify(`Captured snapshot ${slot.toUpperCase()} at ${snapshot.address}.`, 'success');
}

function renderSnapshots() {
    renderSnapshotSlot(el.snapshotA, 'A', state.snapshots.a);
    renderSnapshotSlot(el.snapshotB, 'B', state.snapshots.b);

    const ready = state.snapshots.a && state.snapshots.b;
    el.snapshotStatus.textContent = ready ? 'Ready to diff' : 'Capture A and B';
}

function renderSnapshotSlot(node, label, snapshot) {
    node.textContent = snapshot
        ? `${label}: ${snapshot.address} / ${formatBytes(snapshot.size)} / ${snapshot.capturedAt}`
        : `${label}: empty`;
}

function diffSnapshots() {
    const left = state.snapshots.a;
    const right = state.snapshots.b;
    if (!left || !right) {
        log('Capture both snapshots before diffing.', 'error');
        notify('Capture both snapshots before diffing.', 'error');
        return;
    }

    const leftBytes = bytesFromHex(left.hex);
    const rightBytes = bytesFromHex(right.hex);
    const max = Math.min(leftBytes.length, rightBytes.length);
    const base = parseHex(left.address) || 0n;
    const diffs = [];

    for (let i = 0; i < max; i++) {
        if (leftBytes[i] !== rightBytes[i]) {
            diffs.push({
                offset: i,
                address: formatAddress(base + BigInt(i)),
                a: leftBytes[i].toString(16).padStart(2, '0'),
                b: rightBytes[i].toString(16).padStart(2, '0')
            });
        }
    }

    renderDiff(diffs, Math.abs(leftBytes.length - rightBytes.length));
    if (diffs.length) {
        state.primitiveChecks.diff = true;
        recordPrimitiveProof('diff', `Snapshot diff found ${diffs.length} changed bytes`, {
            left: left.address,
            right: right.address,
            diffs: diffs.slice(0, 30)
        });
    }
    log(`Snapshot diff found ${diffs.length} changed bytes.`, diffs.length ? 'info' : 'success');
    notify(`Snapshot diff found ${diffs.length} changed bytes.`, diffs.length ? 'info' : 'success');
}

function renderDiff(diffs, lengthDelta) {
    clearNode(el.diffView);

    if (!diffs.length && lengthDelta === 0) {
        const placeholder = document.createElement('div');
        placeholder.className = 'placeholder';
        placeholder.textContent = 'Snapshots are identical.';
        el.diffView.appendChild(placeholder);
        return;
    }

    const header = document.createElement('div');
    header.className = 'diff-summary';
    header.textContent = `${diffs.length} changed bytes${lengthDelta ? `, size delta ${lengthDelta}` : ''}`;
    el.diffView.appendChild(header);

    diffs.slice(0, 500).forEach((diff) => {
        const row = document.createElement('div');
        row.className = 'diff-row';
        row.textContent = `${diff.address}  +0x${diff.offset.toString(16)}  ${diff.a} -> ${diff.b}`;
        el.diffView.appendChild(row);
    });
}

function addHistoryEntry(payload) {
    const entry = {
        id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
        address: payload.address,
        size: payload.size,
        range: payload.range,
        module: payload.module,
        favorite: false,
        note: noteForAddress(payload.address)
    };

    state.history = state.history.filter((item) => item.address !== entry.address || item.size !== entry.size);
    state.history.unshift(entry);
    state.history = state.history.slice(0, 60);
    renderHistory();
    scheduleWorkspaceSave();
}

function renderHistory() {
    clearNode(el.historyList);
    el.historyCount.textContent = `${state.history.length} reads`;

    if (!state.history.length) {
        const placeholder = document.createElement('div');
        placeholder.className = 'placeholder';
        placeholder.textContent = 'Read history appears here.';
        el.historyList.appendChild(placeholder);
        return;
    }

    const sorted = [...state.history].sort((a, b) => Number(b.favorite) - Number(a.favorite));
    sorted.forEach((entry) => {
        const row = document.createElement('div');
        row.className = `history-row${entry.favorite ? ' favorite' : ''}`;

        const meta = document.createElement('div');
        meta.className = 'history-meta';

        const address = document.createElement('strong');
        address.textContent = `${entry.address} / ${entry.size} bytes`;

        const detail = document.createElement('span');
        const rangeText = entry.range ? `${entry.range.protection} / ${shortPath(entry.range.filePath)}` : 'manual';
        const moduleText = entry.module ? ` / ${entry.module.name}` : '';
        detail.textContent = `${rangeText}${moduleText}`;
        meta.append(address, detail);

        const actions = document.createElement('div');
        actions.className = 'history-actions';

        const read = document.createElement('button');
        read.type = 'button';
        read.textContent = 'Read';
        read.addEventListener('click', () => {
            el.memAddress.value = entry.address;
            el.memOffset.value = '0x0';
            el.memSize.value = String(entry.size);
            syncSelectedRangeFromAddress();
            switchTab('inspect');
            readCurrentAddress();
        });

        const favorite = document.createElement('button');
        favorite.type = 'button';
        favorite.textContent = entry.favorite ? 'Unfav' : 'Fav';
        favorite.addEventListener('click', () => {
            entry.favorite = !entry.favorite;
            renderHistory();
            scheduleWorkspaceSave();
        });

        actions.append(read, favorite);

        const note = document.createElement('input');
        note.type = 'text';
        note.placeholder = 'Note';
        note.value = entry.note;
        note.addEventListener('input', () => {
            entry.note = note.value;
            setAddressNote(entry.address, note.value);
            scheduleWorkspaceSave();
        });

        row.append(meta, actions, note);
        el.historyList.appendChild(row);
    });
}

function loadModuleSymbols() {
    if (!state.selectedModule) {
        log('Select a module first.', 'error');
        return;
    }

    el.symbolStatus.textContent = `Loading ${el.symbolKind.value} from ${state.selectedModule.name}...`;
    send('module_symbols', {
        module: state.selectedModule.name,
        kind: el.symbolKind.value,
        query: el.symbolQuery.value.trim(),
        limit: 1000
    });
}

function searchFunctions() {
    const query = el.functionSearchQuery.value.trim();
    if (!query) {
        log('Function search query cannot be empty.', 'error');
        return;
    }

    el.symbolStatus.textContent = `Searching functions for ${query}...`;
    send('search_functions', { query, limit: 500 });
}

function resolveAslr() {
    if (!state.selectedModule) {
        log('Select a module first.', 'error');
        return;
    }
    const value = el.aslrValue.value.trim();
    if (!parseHex(value)) {
        log('ASLR value must be hexadecimal.', 'error');
        return;
    }

    send('resolve_aslr', {
        module: state.selectedModule.name,
        mode: el.aslrMode.value,
        value
    });
}

function renderModuleSymbols(payload) {
    el.symbolStatus.textContent = `${payload.results.length} ${payload.kind} / scanned ${payload.totalScanned}`;
    renderSymbolRows(payload.results || []);
}

function renderFunctionSearchResults(payload) {
    el.symbolStatus.textContent = `${payload.results.length} functions matching ${payload.query}`;
    renderSymbolRows(payload.results || []);
}

function renderSymbolRows(symbols) {
    clearNode(el.symbolResults);

    if (!symbols.length) {
        const placeholder = document.createElement('div');
        placeholder.className = 'placeholder';
        placeholder.textContent = 'No symbols found.';
        el.symbolResults.appendChild(placeholder);
        return;
    }

    symbols.forEach((symbol) => {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'symbol-row';

        const name = document.createElement('span');
        name.className = 'symbol-name';
        name.textContent = symbol.name || '(anonymous)';

        const addr = document.createElement('span');
        addr.className = 'symbol-address';
        addr.textContent = symbol.address || symbol.slot || '';

        const meta = document.createElement('span');
        meta.className = 'symbol-meta';
        meta.textContent = `${symbol.kind} / ${symbol.type || 'unknown'} / ${symbol.module}${symbol.offset !== null && symbol.offset !== undefined ? ` +${offsetHex(symbol.offset)}` : ''}`;

        row.append(name, addr, meta);
        row.addEventListener('click', () => {
            const target = symbol.address || symbol.slot;
            if (!target) {
                return;
            }
            el.memAddress.value = target;
            el.memOffset.value = '0x0';
            syncSelectedRangeFromAddress();
            switchTab('inspect');
        });

        el.symbolResults.appendChild(row);
    });
}

function renderAslrResolution(payload) {
    el.aslrResult.textContent = `${payload.relative} = ${payload.absolute}`;
}

function workspacePayload() {
    return {
        version: 1,
        name: el.workspaceName.value.trim() || targetIdentity().name,
        target: targetIdentity(),
        savedAt: new Date().toISOString(),
        activeTab: state.activeTab,
        selectedAddress: addressWithOffset(),
        selectedRange: state.selectedRange,
        history: state.history,
        bookmarks: state.bookmarks,
        addressNotes: state.addressNotes,
        primitiveLeaks: state.primitiveLeaks,
        primitiveCandidates: state.primitiveCandidates,
        primitiveSelectedId: state.primitiveSelectedId,
        primitiveProofs: state.primitiveProofs,
        primitiveChecks: state.primitiveChecks,
        primitiveScan: state.primitiveScan,
        snapshots: state.snapshots,
        v8Graph: state.v8Graph,
        labScript: el.labEditor.value,
        runs: state.runs
    };
}

function applyWorkspacePayload(payload) {
    state.history = Array.isArray(payload.history) ? payload.history : [];
    state.bookmarks = Array.isArray(payload.bookmarks) ? payload.bookmarks : [];
    state.addressNotes = payload.addressNotes && typeof payload.addressNotes === 'object' ? payload.addressNotes : {};
    state.primitiveLeaks = Array.isArray(payload.primitiveLeaks) ? payload.primitiveLeaks : [];
    state.primitiveCandidates = Array.isArray(payload.primitiveCandidates) ? payload.primitiveCandidates : [];
    state.primitiveSelectedId = payload.primitiveSelectedId || (state.primitiveCandidates[0] ? state.primitiveCandidates[0].id : null);
    state.primitiveProofs = Array.isArray(payload.primitiveProofs) ? payload.primitiveProofs : [];
    state.primitiveChecks = payload.primitiveChecks && typeof payload.primitiveChecks === 'object'
        ? { ...Object.fromEntries(PRIMITIVE_CHECKS.map(([key]) => [key, false])), ...payload.primitiveChecks }
        : Object.fromEntries(PRIMITIVE_CHECKS.map(([key]) => [key, false]));
    state.primitiveScan = payload.primitiveScan || null;
    state.snapshots = payload.snapshots || { a: null, b: null };
    state.v8Graph = Array.isArray(payload.v8Graph) ? payload.v8Graph : [];
    state.runs = Array.isArray(payload.runs) ? payload.runs : [];
    state.runComparison = null;
    state.selectedRange = payload.selectedRange || null;

    if (payload.labScript) {
        el.labEditor.value = payload.labScript;
    }
    if (payload.name) {
        el.workspaceName.value = payload.name;
    }
    if (payload.selectedAddress) {
        el.memAddress.value = payload.selectedAddress;
        el.memOffset.value = '0x0';
        syncSelectedRangeFromAddress();
    }

    renderHistory();
    renderBookmarks();
    renderPrimitiveStudio();
    renderRunComparison();
    renderSnapshots();
    renderV8Graph();
    updateActionState();
}

function defaultWorkspaceName() {
    return targetIdentity().name === 'detached' ? 'Detached workspace' : `${targetIdentity().name} research`;
}

function saveWorkspace(options = {}) {
    if (!el.workspaceName.value.trim()) {
        el.workspaceName.value = defaultWorkspaceName();
    }
    const payload = workspacePayload();
    writeJsonStorage(workspaceStorageKey(), payload);
    state.workspaceLoadedAt = payload.savedAt;
    el.workspaceStatus.textContent = `Saved ${new Date(payload.savedAt).toLocaleTimeString()} / ${payload.target.label}`;
    if (!options.silent) {
        log(`Workspace saved for ${payload.target.label}.`, 'success');
    }
}

let workspaceSaveTimer = null;
function scheduleWorkspaceSave() {
    clearTimeout(workspaceSaveTimer);
    workspaceSaveTimer = window.setTimeout(() => saveWorkspace({ silent: true }), 700);
}

function resetWorkspaceState() {
    state.history = [];
    state.bookmarks = [];
    state.addressNotes = {};
    state.primitiveLeaks = [];
    state.primitiveCandidates = [];
    state.primitiveSelectedId = null;
    state.primitiveProofs = [];
    state.primitiveChecks = Object.fromEntries(PRIMITIVE_CHECKS.map(([key]) => [key, false]));
    state.primitiveScan = null;
    state.runs = [];
    state.runComparison = null;
    state.v8Graph = [];
    state.snapshots = { a: null, b: null };
    state.selectedRange = null;
    el.workspaceName.value = defaultWorkspaceName();
    renderHistory();
    renderBookmarks();
    renderPrimitiveStudio();
    renderRunComparison();
    renderSnapshots();
    renderV8Graph();
}

function loadWorkspaceForTarget(silent = false) {
    const payload = readJsonStorage(workspaceStorageKey(), null);
    if (!payload) {
        resetWorkspaceState();
        el.workspaceStatus.textContent = `New workspace / ${targetIdentity().label}`;
        if (!silent) {
            log('No saved workspace for this target yet.');
        }
        return;
    }

    applyWorkspacePayload(payload);
    state.workspaceLoadedAt = payload.savedAt || null;
    el.workspaceStatus.textContent = `Loaded ${payload.savedAt ? new Date(payload.savedAt).toLocaleTimeString() : ''} / ${targetIdentity().label}`;
    if (!silent) {
        log(`Workspace loaded for ${targetIdentity().label}.`, 'success');
    }
}

function addBookmark(kind = el.bookmarkKind.value, note = el.bookmarkNote.value.trim()) {
    const address = addressWithOffset();
    if (!address) {
        log('Select an address before adding a bookmark.', 'error');
        return;
    }
    const normalized = normalizeAddress(address);
    const existing = state.bookmarks.find((bookmark) => normalizeAddress(bookmark.address) === normalized && bookmark.kind === kind);
    const bookmark = existing || {
        id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
        kind,
        address,
        createdAt: new Date().toISOString()
    };

    bookmark.note = note || noteForAddress(address);
    bookmark.range = state.selectedRange;
    bookmark.module = state.currentRead ? state.currentRead.module : null;

    if (!existing) {
        state.bookmarks.unshift(bookmark);
    }
    if (bookmark.note) {
        setAddressNote(address, bookmark.note);
    }
    el.bookmarkNote.value = '';
    renderBookmarks();
    scheduleWorkspaceSave();
    log(`Bookmarked ${address} as ${BOOKMARK_LABELS[kind] || kind}.`, 'success');
}

function removeBookmark(id) {
    state.bookmarks = state.bookmarks.filter((bookmark) => bookmark.id !== id);
    renderBookmarks();
    scheduleWorkspaceSave();
}

function renderBookmarks() {
    clearNode(el.bookmarkList);
    el.bookmarkCount.textContent = `${state.bookmarks.length} bookmarks`;
    updateActionState();

    if (!state.bookmarks.length) {
        const placeholder = document.createElement('div');
        placeholder.className = 'placeholder';
        placeholder.textContent = 'Bookmarks appear here.';
        el.bookmarkList.appendChild(placeholder);
        return;
    }

    state.bookmarks.forEach((bookmark) => {
        const row = document.createElement('div');
        row.className = `bookmark-row bookmark-${bookmark.kind}`;

        const meta = document.createElement('div');
        meta.className = 'bookmark-meta';
        const title = document.createElement('strong');
        title.textContent = `${bookmark.address} / ${BOOKMARK_LABELS[bookmark.kind] || bookmark.kind}`;
        const detail = document.createElement('span');
        const rangeText = bookmark.range ? `${bookmark.range.protection} / ${shortPath(bookmark.range.filePath)}` : 'manual';
        const moduleText = bookmark.module ? ` / ${bookmark.module.name}` : '';
        detail.textContent = `${rangeText}${moduleText}`;
        meta.append(title, detail);

        const note = document.createElement('input');
        note.type = 'text';
        note.className = 'bookmark-note';
        note.placeholder = 'Note';
        note.value = bookmark.note || noteForAddress(bookmark.address);
        note.addEventListener('input', () => {
            bookmark.note = note.value;
            setAddressNote(bookmark.address, note.value);
            scheduleWorkspaceSave();
        });

        const actions = document.createElement('div');
        actions.className = 'bookmark-actions';

        const read = document.createElement('button');
        read.type = 'button';
        read.textContent = 'Read';
        read.addEventListener('click', () => {
            el.memAddress.value = bookmark.address;
            el.memOffset.value = '0x0';
            syncSelectedRangeFromAddress();
            switchTab('inspect');
            readCurrentAddress();
        });

        const remove = document.createElement('button');
        remove.type = 'button';
        remove.textContent = 'Remove';
        remove.addEventListener('click', () => removeBookmark(bookmark.id));

        actions.append(read, remove);
        row.append(meta, note, actions);
        el.bookmarkList.appendChild(row);
    });
}

function captureRunSnapshot() {
    const run = {
        id: `${Date.now()}`,
        capturedAt: new Date().toISOString(),
        target: targetIdentity(),
        pid: state.pid,
        moduleCount: state.modules.length,
        rangeCount: state.ranges.length,
        rwxCount: state.ranges.filter((range) => range.protection === 'rwx').length,
        modules: state.modules.map((module) => ({
            name: module.name,
            base: module.base,
            size: module.size,
            path: module.path || '',
            protections: module.protections || []
        })),
        ranges: state.ranges.map((range) => ({
            base: range.base,
            end: range.end,
            size: range.size,
            protection: range.protection,
            fileName: range.fileName || '',
            filePath: range.filePath || ''
        }))
    };

    state.runs.unshift(run);
    state.runs = state.runs.slice(0, 8);
    state.runComparison = null;
    renderRunComparison();
    scheduleWorkspaceSave();
    log(`Captured run with ${run.moduleCount} modules and ${run.rangeCount} ranges.`, 'success');
}

function moduleKey(module) {
    return `${module.name}|${module.path}|${module.size}`;
}

function compareRuns() {
    if (state.runs.length < 2) {
        log('Capture at least two runs before comparing.', 'error');
        return;
    }

    const current = state.runs[0];
    const previous = state.runs[1];
    const currentModules = new Map(current.modules.map((module) => [moduleKey(module), module]));
    const previousModules = new Map(previous.modules.map((module) => [moduleKey(module), module]));
    const shifted = [];
    const added = [];
    const removed = [];

    currentModules.forEach((module, key) => {
        const before = previousModules.get(key);
        if (!before) {
            added.push(module);
            return;
        }
        if (before.base !== module.base) {
            shifted.push({ name: module.name, before: before.base, after: module.base, path: module.path });
        }
    });

    previousModules.forEach((module, key) => {
        if (!currentModules.has(key)) {
            removed.push(module);
        }
    });

    state.runComparison = {
        previous,
        current,
        shifted,
        added,
        removed,
        rangeDelta: current.rangeCount - previous.rangeCount,
        rwxDelta: current.rwxCount - previous.rwxCount
    };
    renderRunComparison();
    scheduleWorkspaceSave();
}

function renderRunComparison() {
    clearNode(el.runCompareOutput);
    updateActionState();

    if (!state.runComparison) {
        if (!state.runs.length) {
            const placeholder = document.createElement('div');
            placeholder.className = 'placeholder';
            placeholder.textContent = 'Run comparison appears here.';
            el.runCompareOutput.appendChild(placeholder);
            return;
        }

        state.runs.forEach((run) => {
            const card = document.createElement('div');
            card.className = 'run-card';
            const title = document.createElement('strong');
            title.textContent = `${new Date(run.capturedAt).toLocaleString()} / PID ${run.pid || '-'}`;
            const detail = document.createElement('span');
            detail.textContent = `${run.moduleCount} modules / ${run.rangeCount} ranges / ${run.rwxCount} RWX`;
            card.append(title, detail);
            el.runCompareOutput.appendChild(card);
        });
        return;
    }

    const comparison = state.runComparison;
    const summary = document.createElement('div');
    summary.className = 'run-card';
    const title = document.createElement('strong');
    title.textContent = `${new Date(comparison.previous.capturedAt).toLocaleString()} -> ${new Date(comparison.current.capturedAt).toLocaleString()}`;
    const detail = document.createElement('span');
    detail.textContent = `${comparison.shifted.length} shifted / ${comparison.added.length} added / ${comparison.removed.length} removed / ranges ${comparison.rangeDelta >= 0 ? '+' : ''}${comparison.rangeDelta} / RWX ${comparison.rwxDelta >= 0 ? '+' : ''}${comparison.rwxDelta}`;
    summary.append(title, detail);
    el.runCompareOutput.appendChild(summary);

    comparison.shifted.slice(0, 120).forEach((item) => {
        const row = document.createElement('div');
        row.className = 'run-card';
        const name = document.createElement('strong');
        name.textContent = item.name;
        const detailLine = document.createElement('span');
        detailLine.textContent = `${item.before} -> ${item.after} / ${item.path || 'anonymous'}`;
        row.append(name, detailLine);
        el.runCompareOutput.appendChild(row);
    });
}

function escapeHtml(value) {
    return String(value || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function markdownReport() {
    const target = targetIdentity();
    const lines = [
        `# KittyV8 Session - ${target.name}`,
        '',
        `- Target: ${target.label}`,
        `- PID: ${state.pid || '-'}`,
        `- Modules: ${state.modules.length}`,
        `- Ranges: ${state.ranges.length}`,
        `- Bookmarks: ${state.bookmarks.length}`,
        `- History reads: ${state.history.length}`,
        `- Trace events: ${state.traceEvents.length}`,
        '',
        '## Bookmarks',
        ''
    ];

    state.bookmarks.forEach((bookmark) => {
        lines.push(`- ${bookmark.address} / ${BOOKMARK_LABELS[bookmark.kind] || bookmark.kind} / ${bookmark.note || ''}`);
    });

    lines.push('', '## Notes', '');
    Object.entries(state.addressNotes).forEach(([address, note]) => {
        lines.push(`- ${address}: ${note}`);
    });

    lines.push('', '## Recent Reads', '');
    state.history.slice(0, 30).forEach((entry) => {
        lines.push(`- ${entry.address} / ${entry.size} bytes / ${entry.note || ''}`);
    });

    lines.push('', '## Primitive Studio', '');
    lines.push(`- Score: ${primitiveScore()}`);
    lines.push(`- Candidates: ${state.primitiveCandidates.length}`);
    lines.push(`- Leaks: ${state.primitiveLeaks.length}`);
    PRIMITIVE_CHECKS.forEach(([key, label]) => {
        lines.push(`- [${state.primitiveChecks[key] ? 'x' : ' '}] ${label}`);
    });
    state.primitiveCandidates.slice(0, 15).forEach((candidate) => {
        lines.push(`- Candidate ${candidate.address} / score ${candidate.score} / ${candidate.reasons.join(', ')}`);
    });

    if (state.runComparison) {
        lines.push('', '## Run Comparison', '');
        lines.push(`- Shifted modules: ${state.runComparison.shifted.length}`);
        lines.push(`- Added modules: ${state.runComparison.added.length}`);
        lines.push(`- Removed modules: ${state.runComparison.removed.length}`);
        lines.push(`- Range delta: ${state.runComparison.rangeDelta}`);
        lines.push(`- RWX delta: ${state.runComparison.rwxDelta}`);
    }

    return lines.join('\n');
}

function htmlReport() {
    const md = markdownReport();
    const body = md.split('\n').map((line) => {
        if (line.startsWith('# ')) return `<h1>${escapeHtml(line.slice(2))}</h1>`;
        if (line.startsWith('## ')) return `<h2>${escapeHtml(line.slice(3))}</h2>`;
        if (line.startsWith('- ')) return `<li>${escapeHtml(line.slice(2))}</li>`;
        return line ? `<p>${escapeHtml(line)}</p>` : '';
    }).join('\n');
    return `<!doctype html><html><head><meta charset="utf-8"><title>KittyV8 Session</title><style>body{font-family:system-ui,sans-serif;background:#0d0f0e;color:#e6ece8;padding:32px}h1,h2{color:#20c997}li,p{font-family:monospace}</style></head><body>${body}</body></html>`;
}

function downloadText(filename, content, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
}

function exportMarkdownReport() {
    saveWorkspace({ silent: true });
    downloadText(`kittyV8-session-${Date.now()}.md`, markdownReport(), 'text/markdown');
}

function exportHtmlReport() {
    saveWorkspace({ silent: true });
    downloadText(`kittyV8-session-${Date.now()}.html`, htmlReport(), 'text/html');
}

function rangeForAddressLocal(address) {
    return state.ranges.find((range) => rangeContains(range, address)) || null;
}

function moduleForAddressLocal(address) {
    const pointer = parseHex(address);
    if (pointer === null) {
        return null;
    }
    return state.modules.find((module) => {
        const start = parseHex(module.base);
        const end = parseHex(module.end);
        return start !== null && end !== null && pointer >= start && pointer < end;
    }) || null;
}

function primitiveSelectedCandidate() {
    return state.primitiveCandidates.find((candidate) => candidate.id === state.primitiveSelectedId) || null;
}

function primitiveCandidateKind(candidate) {
    if (!candidate || !candidate.range) {
        return 'interesting-object';
    }
    if (candidate.range.protection === 'rwx') {
        return 'rwx';
    }
    const tags = rangeTags(candidate.range);
    if (tags.includes('heap') || (!candidate.range.filePath && candidate.range.protection.includes('w'))) {
        return 'candidate-heap-object';
    }
    return 'interesting-object';
}

function scorePrimitiveCandidate(candidate) {
    const reasons = [];
    let score = 20;

    if (candidate.range) {
        score += 15;
        reasons.push('mapped readable');
        if (candidate.range.protection.includes('w')) {
            score += 20;
            reasons.push('writable');
        }
        if (candidate.range.protection.includes('x')) {
            score += 8;
            reasons.push('executable');
        }
        if (candidate.range.protection === 'rwx') {
            score += 12;
            reasons.push('RWX');
        }
        const tags = rangeTags(candidate.range);
        if (tags.includes('heap')) {
            score += 15;
            reasons.push('heap-like');
        }
        if (tags.includes('anonymous')) {
            score += 7;
            reasons.push('anonymous');
        }
    }
    if (candidate.module) {
        score += 5;
        reasons.push(candidate.module.name);
    }
    if (candidate.previewAscii || candidate.previewHex) {
        score += 5;
        reasons.push('preview');
    }
    if (noteForAddress(candidate.address)) {
        score += 5;
        reasons.push('noted');
    }

    return {
        score: Math.min(100, score),
        reasons
    };
}

function primitiveScore() {
    const selected = primitiveSelectedCandidate();
    const candidateScore = selected ? selected.score : Math.max(0, ...state.primitiveCandidates.map((candidate) => candidate.score || 0));
    const checkScore = PRIMITIVE_CHECKS.reduce((total, [key]) => total + (state.primitiveChecks[key] ? 8 : 0), 0);
    const proofScore = Math.min(20, state.primitiveProofs.length * 4);
    return Math.min(100, Math.round(candidateScore * 0.55 + checkScore + proofScore));
}

function setPrimitiveCheck(key, value = true) {
    state.primitiveChecks[key] = Boolean(value);
    renderPrimitiveStudio();
    scheduleWorkspaceSave();
}

function recordPrimitiveProof(kind, message, data = {}) {
    state.primitiveProofs.unshift({
        id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
        ts: new Date().toISOString(),
        kind,
        message,
        data
    });
    state.primitiveProofs = state.primitiveProofs.slice(0, 80);
    renderPrimitiveStudio();
    scheduleWorkspaceSave();
}

function buildPrimitiveCandidate(result, index) {
    const range = result.range || rangeForAddressLocal(result.address);
    const module = result.module || moduleForAddressLocal(result.address);
    const candidate = {
        id: `${result.address}-${result.offset || 0}-${index}`,
        address: result.address,
        offset: result.offset || 0,
        size: result.size || 0,
        previewHex: result.previewHex || '',
        previewAscii: result.previewAscii || '',
        range,
        module,
        markerMode: state.primitiveScan ? state.primitiveScan.mode : el.primitiveMarkerMode.value,
        markerQuery: state.primitiveScan ? state.primitiveScan.query : el.primitiveMarkerQuery.value.trim()
    };
    const scored = scorePrimitiveCandidate(candidate);
    candidate.score = scored.score;
    candidate.reasons = scored.reasons;
    return candidate;
}

function markerRandomSuffix() {
    const bytes = new Uint8Array(4);
    if (window.crypto && window.crypto.getRandomValues) {
        window.crypto.getRandomValues(bytes);
    } else {
        for (let index = 0; index < bytes.length; index++) {
            bytes[index] = Math.floor(Math.random() * 256);
        }
    }
    return Array.from(bytes).map((byte) => byte.toString(16).padStart(2, '0')).join('').toUpperCase();
}

function setPrimitiveAutoStatus(message, phase = state.primitiveAuto.phase) {
    state.primitiveAuto.phase = phase;
    el.primitiveAutoStatus.textContent = message;
}

function generateControlledMarker() {
    const stamp = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14);
    const marker = `KDGB-${stamp}-${markerRandomSuffix()}`;

    state.primitiveAuto = {
        marker,
        phase: 'marker',
        armed: false,
        beforeCount: null,
        afterCount: null
    };
    el.primitiveMarkerMode.value = 'ascii';
    el.primitiveScope.value = 'readable';
    el.primitiveMarkerQuery.value = marker;
    el.primitiveMarkerQuery.focus();
    el.primitiveMarkerQuery.select();
    setPrimitiveAutoStatus(`Marker ready: ${marker}`, 'marker');
    updateActionState();
    scheduleWorkspaceSave();
    notify('Controlled marker generated.', 'success');
    log(`Generated primitive marker ${marker}.`, 'success');
}

function scanPrimitiveMarker(purpose = 'manual') {
    const query = el.primitiveMarkerQuery.value.trim();
    if (!query) {
        log('Primitive marker cannot be empty.', 'error');
        notify('Primitive marker cannot be empty.', 'error');
        return;
    }
    if (!state.attached) {
        log('Attach to a renderer before scanning a marker.', 'error');
        notify('Attach to a renderer before scanning a marker.', 'error');
        return;
    }
    const scope = el.primitiveScope.value;
    const options = {
        maxRanges: 120,
        maxBytes: parseInt(el.primitiveMaxBytes.value, 10) || 65536,
        maxResults: 300,
        protection: scope === 'heap' ? 'writable' : scope,
        heapOnly: scope === 'heap',
        writableOnly: scope === 'writable'
    };
    state.primitivePendingScan = purpose;
    if (!send('primitive_scan_marker', {
        mode: el.primitiveMarkerMode.value,
        query,
        options
    })) {
        state.primitivePendingScan = null;
        return;
    }
    el.primitiveCandidateCount.textContent = 'Scanning...';
    const label = purpose === 'before' ? 'before trigger' : purpose === 'after' ? 'after trigger' : 'marker';
    setPrimitiveAutoStatus(`Scanning ${label}...`, purpose);
    switchTab('primitive');
    log(`Primitive marker scan started (${el.primitiveMarkerMode.value}).`);
}

function scanPrimitiveBefore() {
    state.primitiveAuto.armed = false;
    scanPrimitiveMarker('before');
}

function armPrimitiveTrigger() {
    if (!el.primitiveMarkerQuery.value.trim()) {
        notify('Generate or enter a marker first.', 'error');
        return;
    }
    state.primitiveAuto.armed = true;
    setPrimitiveAutoStatus('Armed. Perform the action in Chromium, then click Scan After.', 'armed');
    updateActionState();
    scheduleWorkspaceSave();
    notify('Trigger recorder armed.', 'info');
    log('Primitive trigger recorder armed.');
}

function scanPrimitiveAfter() {
    scanPrimitiveMarker('after');
}

function renderPrimitiveScanResults(payload) {
    const purpose = state.primitivePendingScan || 'manual';
    state.primitiveScan = payload;
    state.primitiveCandidates = (payload.results || []).map((result, index) => buildPrimitiveCandidate(result, index));
    state.primitiveCandidates.sort((left, right) => right.score - left.score);
    state.primitiveSelectedId = state.primitiveCandidates.length ? state.primitiveCandidates[0].id : null;
    state.primitiveChecks.marker = state.primitiveCandidates.length > 0;

    if (purpose === 'before') {
        state.primitiveAuto.beforeCount = state.primitiveCandidates.length;
        state.primitiveAuto.afterCount = null;
        state.primitiveAuto.armed = false;
        setPrimitiveAutoStatus(`Before scan complete: ${state.primitiveCandidates.length} candidates. Arm trigger when ready.`, 'baseline');
    } else if (purpose === 'after') {
        state.primitiveAuto.afterCount = state.primitiveCandidates.length;
        state.primitiveAuto.armed = false;
        const before = state.primitiveAuto.beforeCount;
        const delta = before === null ? null : state.primitiveCandidates.length - before;
        if (delta !== null && delta !== 0) {
            state.primitiveChecks.diff = true;
        }
        setPrimitiveAutoStatus(
            delta === null
                ? `After scan complete: ${state.primitiveCandidates.length} candidates.`
                : `After scan complete: ${state.primitiveCandidates.length} candidates (${delta >= 0 ? '+' : ''}${delta}).`,
            'after'
        );
    } else {
        setPrimitiveAutoStatus(`Scan complete: ${state.primitiveCandidates.length} candidates.`, 'manual');
    }
    state.primitivePendingScan = null;

    renderPrimitiveStudio();
    scheduleWorkspaceSave();
    notify(`Primitive scan returned ${state.primitiveCandidates.length} candidates.`, state.primitiveCandidates.length ? 'success' : 'info');
    log(`Primitive scan returned ${state.primitiveCandidates.length} candidates across ${payload.rangesScanned} ranges.`, state.primitiveCandidates.length ? 'success' : 'info');
}

function addPrimitiveLeak(addressValue = el.primitiveLeakInput.value.trim()) {
    const address = formatAddress(addressValue);
    if (!address) {
        log('Leak must be a hexadecimal address.', 'error');
        return;
    }
    const normalized = normalizeAddress(address);
    if (state.primitiveLeaks.some((leak) => normalizeAddress(leak.address) === normalized)) {
        log('Leak already tracked.', 'error');
        return;
    }

    const range = rangeForAddressLocal(address);
    const module = moduleForAddressLocal(address);
    const leak = {
        id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
        address,
        range,
        module,
        createdAt: new Date().toISOString(),
        relative: ''
    };
    if (module) {
        const absolute = parseHex(address);
        const base = parseHex(module.base);
        if (absolute !== null && base !== null) {
            leak.relative = formatAddress(absolute - base);
        }
    }

    state.primitiveLeaks.unshift(leak);
    state.primitiveChecks.leak = true;
    el.primitiveLeakInput.value = '';
    renderPrimitiveStudio();
    scheduleWorkspaceSave();
    log(`Tracked leak ${address}.`, 'success');
}

function removePrimitiveLeak(id) {
    state.primitiveLeaks = state.primitiveLeaks.filter((leak) => leak.id !== id);
    state.primitiveChecks.leak = state.primitiveLeaks.length > 0;
    renderPrimitiveStudio();
    scheduleWorkspaceSave();
}

function selectPrimitiveCandidate(id) {
    state.primitiveSelectedId = id;
    const candidate = primitiveSelectedCandidate();
    if (candidate) {
        state.primitiveChecks.read = Boolean(candidate.range);
        state.primitiveChecks.write = Boolean(candidate.range && candidate.range.protection.includes('w'));
    }
    renderPrimitiveStudio();
    scheduleWorkspaceSave();
}

function validatePrimitiveCandidateRead() {
    const candidate = primitiveSelectedCandidate();
    if (!candidate) {
        log('Select a primitive candidate first.', 'error');
        return;
    }
    el.memAddress.value = candidate.address;
    el.memOffset.value = '0x0';
    syncSelectedRangeFromAddress();
    state.primitiveChecks.read = true;
    recordPrimitiveProof('read', `Read validation requested for ${candidate.address}`, {
        address: candidate.address,
        range: candidate.range
    });
    switchTab('inspect');
    readCurrentAddress();
}

function analyzePrimitiveCandidateV8() {
    const candidate = primitiveSelectedCandidate();
    if (!candidate) {
        log('Select a primitive candidate first.', 'error');
        return;
    }
    el.memAddress.value = candidate.address;
    el.memOffset.value = '0x0';
    syncSelectedRangeFromAddress();
    recordPrimitiveProof('v8', `V8 analysis requested for ${candidate.address}`, { address: candidate.address });
    analyzeCurrentAddress();
}

function bookmarkPrimitiveCandidate() {
    const candidate = primitiveSelectedCandidate();
    if (!candidate) {
        log('Select a primitive candidate first.', 'error');
        return;
    }
    el.memAddress.value = candidate.address;
    el.memOffset.value = '0x0';
    syncSelectedRangeFromAddress();
    addBookmark(primitiveCandidateKind(candidate), `Primitive candidate score ${candidate.score}`);
}

function primitiveProofMarkdown() {
    const selected = primitiveSelectedCandidate();
    const lines = [
        '# KittyV8 Primitive Proof',
        '',
        `- Target: ${targetIdentity().label}`,
        `- Selected: ${selected ? selected.address : '-'}`,
        `- Score: ${primitiveScore()}`,
        `- Candidates: ${state.primitiveCandidates.length}`,
        `- Leaks: ${state.primitiveLeaks.length}`,
        '',
        '## Checklist',
        ''
    ];
    PRIMITIVE_CHECKS.forEach(([key, label]) => {
        lines.push(`- [${state.primitiveChecks[key] ? 'x' : ' '}] ${label}`);
    });
    lines.push('', '## Candidates', '');
    state.primitiveCandidates.slice(0, 20).forEach((candidate) => {
        const rangeText = candidate.range ? `${candidate.range.protection} ${shortPath(candidate.range.filePath)}` : 'unmapped';
        lines.push(`- ${candidate.address} / score ${candidate.score} / ${rangeText} / ${candidate.reasons.join(', ')}`);
    });
    lines.push('', '## Proof Events', '');
    state.primitiveProofs.forEach((proof) => {
        lines.push(`- ${new Date(proof.ts).toLocaleString()} / ${proof.kind}: ${proof.message}`);
    });
    return lines.join('\n');
}

function exportPrimitiveProof() {
    downloadText(`kittyV8-primitive-proof-${Date.now()}.md`, primitiveProofMarkdown(), 'text/markdown');
}

function appendPrimitiveIntel(title, data = {}) {
    clearNode(el.primitiveIntelOutput);

    const block = document.createElement('div');
    block.className = 'primitive-intel-block';
    const heading = document.createElement('strong');
    heading.textContent = title;
    const pre = document.createElement('pre');
    pre.textContent = JSON.stringify(data, null, 2);
    block.append(heading, pre);
    el.primitiveIntelOutput.appendChild(block);
}

function detectV8Intelligence() {
    if (!state.attached) {
        notify('Attach to a renderer before detecting V8.', 'error');
        return;
    }
    if (send('detect_v8')) {
        appendPrimitiveIntel('Detecting V8...', { status: 'pending' });
        notify('V8 detection requested.', 'info');
    }
}

function classifySelectedObject() {
    const candidate = primitiveSelectedCandidate();
    if (!candidate) {
        notify('Select a primitive candidate first.', 'error');
        return;
    }
    const payload = {
        address: candidate.address,
        profile: el.v8ProfileSelect.value || 'generic-pointer-compression',
        cageBase: el.v8CageBase.value.trim() || undefined
    };
    if (send('classify_object', payload)) {
        appendPrimitiveIntel('Classifying selected object...', { address: candidate.address });
        notify('Object classification requested.', 'info');
    }
}

function safeWriteValidateSelected() {
    const candidate = primitiveSelectedCandidate();
    if (!candidate) {
        notify('Select a primitive candidate first.', 'error');
        return;
    }
    const pattern = el.safeWritePattern.value.trim();
    if (!pattern) {
        notify('Safe write pattern is empty.', 'error');
        return;
    }
    if (send('safe_write_validate', {
        address: candidate.address,
        pattern,
        limit: 16
    })) {
        notify('Safe write validation requested.', 'info');
        log(`Safe write validation requested for ${candidate.address}.`);
    }
}

function primitiveNotebookMarkdown() {
    const lines = [
        '# KittyV8 Exploit Notebook',
        '',
        `- Target: ${targetIdentity().label}`,
        `- Generated: ${new Date().toISOString()}`,
        `- Candidates: ${state.primitiveCandidates.length}`,
        `- Proof events: ${state.primitiveProofs.length}`,
        '',
        '## Proof Cells',
        ''
    ];

    if (!state.primitiveProofs.length) {
        lines.push('_No proof cells yet._');
    } else {
        state.primitiveProofs.forEach((proof) => {
            lines.push(`### ${proof.kind} - ${new Date(proof.ts).toLocaleString()}`);
            lines.push('');
            lines.push(proof.message);
            lines.push('');
            lines.push('```json');
            lines.push(JSON.stringify(proof.data || {}, null, 2));
            lines.push('```');
            lines.push('');
        });
    }

    return lines.join('\n');
}

function primitiveNotebookHtml() {
    return `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <title>KittyV8 Exploit Notebook</title>
  <style>
    body { font-family: system-ui, sans-serif; margin: 32px; color: #1c1f26; }
    pre { background: #f4f5f8; border: 1px solid #cfd4dc; padding: 12px; overflow: auto; }
    article { border-left: 4px solid #2563eb; padding-left: 14px; margin: 20px 0; }
  </style>
</head>
<body>
  <h1>KittyV8 Exploit Notebook</h1>
  <p><strong>Target:</strong> ${escapeHtml(targetIdentity().label)}</p>
  <p><strong>Generated:</strong> ${escapeHtml(new Date().toISOString())}</p>
  ${state.primitiveProofs.map((proof) => `<article>
    <h2>${escapeHtml(proof.kind)} - ${escapeHtml(new Date(proof.ts).toLocaleString())}</h2>
    <p>${escapeHtml(proof.message)}</p>
    <pre>${escapeHtml(JSON.stringify(proof.data || {}, null, 2))}</pre>
  </article>`).join('\n') || '<p>No proof cells yet.</p>'}
</body>
</html>`;
}

function exportPrimitiveNotebookMarkdown() {
    downloadText(`kittyV8-exploit-notebook-${Date.now()}.md`, primitiveNotebookMarkdown(), 'text/markdown');
    notify('Notebook Markdown exported.', 'success');
}

function exportPrimitiveNotebookHtml() {
    downloadText(`kittyV8-exploit-notebook-${Date.now()}.html`, primitiveNotebookHtml(), 'text/html');
    notify('Notebook HTML exported.', 'success');
}

function renderPrimitiveStudio() {
    renderPrimitiveScore();
    renderPrimitiveLeaks();
    renderPrimitiveChecklist();
    renderPrimitiveCandidates();
    renderPrimitiveSelected();
    renderPrimitiveProofs();
    renderPrimitiveNotebook();
    updateActionState();
}

function renderPrimitiveScore() {
    const score = primitiveScore();
    el.primitiveScore.textContent = `Score ${score}`;
    Array.from(el.primitiveScoreStrip.children).forEach((child, index) => {
        const key = PRIMITIVE_CHECKS[index] ? PRIMITIVE_CHECKS[index][0] : '';
        child.classList.toggle('active', Boolean(state.primitiveChecks[key]));
    });
}

function renderPrimitiveLeaks() {
    clearNode(el.primitiveLeakList);
    if (!state.primitiveLeaks.length) {
        const placeholder = document.createElement('div');
        placeholder.className = 'placeholder';
        placeholder.textContent = 'Tracked leaks appear here.';
        el.primitiveLeakList.appendChild(placeholder);
        return;
    }
    state.primitiveLeaks.forEach((leak) => {
        const row = document.createElement('div');
        row.className = 'primitive-leak-row-item';
        const meta = document.createElement('div');
        meta.className = 'primitive-meta';
        const title = document.createElement('strong');
        title.textContent = leak.address;
        const detail = document.createElement('span');
        const moduleText = leak.module ? `${leak.module.name}${leak.relative ? ` + ${leak.relative}` : ''}` : 'no module';
        const rangeText = leak.range ? `${leak.range.protection} / ${shortPath(leak.range.filePath)}` : 'unmapped';
        detail.textContent = `${moduleText} / ${rangeText}`;
        meta.append(title, detail);

        const use = document.createElement('button');
        use.type = 'button';
        use.textContent = 'Use';
        use.addEventListener('click', () => {
            el.memAddress.value = leak.address;
            el.memOffset.value = '0x0';
            syncSelectedRangeFromAddress();
            switchTab('inspect');
        });

        const remove = document.createElement('button');
        remove.type = 'button';
        remove.textContent = 'Remove';
        remove.addEventListener('click', () => removePrimitiveLeak(leak.id));

        row.append(meta, use, remove);
        el.primitiveLeakList.appendChild(row);
    });
}

function renderPrimitiveChecklist() {
    clearNode(el.primitiveChecklist);
    PRIMITIVE_CHECKS.forEach(([key, label]) => {
        const item = document.createElement('label');
        item.className = 'primitive-check';
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.checked = Boolean(state.primitiveChecks[key]);
        input.addEventListener('change', () => setPrimitiveCheck(key, input.checked));
        const span = document.createElement('span');
        span.textContent = label;
        item.append(input, span);
        el.primitiveChecklist.appendChild(item);
    });
}

function renderPrimitiveCandidates() {
    clearNode(el.primitiveCandidateList);
    el.primitiveCandidateCount.textContent = `${state.primitiveCandidates.length} candidates`;
    if (!state.primitiveCandidates.length) {
        const placeholder = document.createElement('div');
        placeholder.className = 'placeholder';
        placeholder.textContent = 'Scan a controlled marker to build candidates.';
        el.primitiveCandidateList.appendChild(placeholder);
        return;
    }

    state.primitiveCandidates.forEach((candidate) => {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = `primitive-candidate-row${candidate.id === state.primitiveSelectedId ? ' active' : ''}`;
        const title = document.createElement('strong');
        title.textContent = `${candidate.address} / ${candidate.score}`;
        const detail = document.createElement('span');
        const rangeText = candidate.range ? `${candidate.range.protection} / ${shortPath(candidate.range.filePath)}` : 'unmapped';
        const moduleText = candidate.module ? ` / ${candidate.module.name}` : '';
        detail.textContent = `${rangeText}${moduleText}`;
        const preview = document.createElement('code');
        preview.textContent = `${candidate.previewHex || ''} ${candidate.previewAscii || ''}`.trim() || candidate.reasons.join(', ');
        row.append(title, detail, preview);
        row.addEventListener('click', () => selectPrimitiveCandidate(candidate.id));
        el.primitiveCandidateList.appendChild(row);
    });
}

function renderPrimitiveSelected() {
    clearNode(el.primitiveSelected);
    const candidate = primitiveSelectedCandidate();
    if (!candidate) {
        const empty = document.createElement('span');
        empty.textContent = 'No primitive candidate selected';
        el.primitiveSelected.appendChild(empty);
        el.primitiveProofStatus.textContent = 'No candidate selected';
        return;
    }
    const title = document.createElement('strong');
    title.textContent = `${candidate.address} / score ${candidate.score}`;
    const detail = document.createElement('span');
    const writable = candidate.range && candidate.range.protection.includes('w') ? 'writable' : 'read-only';
    detail.textContent = `${writable} / ${candidate.reasons.join(', ') || 'candidate'}`;
    el.primitiveSelected.append(title, detail);
    el.primitiveProofStatus.textContent = `${candidate.reasons.slice(0, 3).join(', ') || 'Candidate selected'}`;
}

function renderPrimitiveProofs() {
    clearNode(el.primitiveProofList);
    if (!state.primitiveProofs.length) {
        const placeholder = document.createElement('div');
        placeholder.className = 'placeholder';
        placeholder.textContent = 'Proof events appear here.';
        el.primitiveProofList.appendChild(placeholder);
        return;
    }
    state.primitiveProofs.forEach((proof) => {
        const row = document.createElement('div');
        row.className = `primitive-proof-row proof-${proof.kind}`;
        const title = document.createElement('strong');
        title.textContent = `${new Date(proof.ts).toLocaleTimeString()} / ${proof.kind}`;
        const detail = document.createElement('span');
        detail.textContent = proof.message;
        row.append(title, detail);
        el.primitiveProofList.appendChild(row);
    });
}

function renderPrimitiveNotebook() {
    clearNode(el.primitiveNotebook);
    if (!state.primitiveProofs.length) {
        const placeholder = document.createElement('div');
        placeholder.className = 'placeholder';
        placeholder.textContent = 'Notebook cells appear as evidence is collected.';
        el.primitiveNotebook.appendChild(placeholder);
        return;
    }

    state.primitiveProofs.slice(0, 12).forEach((proof) => {
        const cell = document.createElement('div');
        cell.className = 'notebook-cell';
        const title = document.createElement('strong');
        title.textContent = `${proof.kind} / ${new Date(proof.ts).toLocaleTimeString()}`;
        const body = document.createElement('span');
        body.textContent = proof.message;
        cell.append(title, body);
        el.primitiveNotebook.appendChild(cell);
    });
}

function isTypingTarget(target) {
    if (!target) {
        return false;
    }
    const tag = target.tagName ? target.tagName.toLowerCase() : '';
    return target.isContentEditable || tag === 'input' || tag === 'textarea' || tag === 'select';
}

function commandDefinitions() {
    return [
        { title: 'Read memory', detail: addressWithOffset() || 'No address', type: 'command', enabled: state.attached, action: readCurrentAddress },
        { title: 'Next chunk', detail: `${currentReadSize()} bytes`, type: 'command', enabled: state.attached, action: () => moveChunk('next') },
        { title: 'Previous chunk', detail: `${currentReadSize()} bytes`, type: 'command', enabled: state.attached, action: () => moveChunk('prev') },
        { title: 'Analyze V8', detail: addressWithOffset() || 'No address', type: 'command', enabled: state.attached, action: analyzeCurrentAddress },
        { title: 'Refresh processes', detail: 'Target list', type: 'command', enabled: true, action: () => send('list_processes') },
        { title: 'Snapshot ranges', detail: 'Modules and readable ranges', type: 'command', enabled: state.attached, action: requestTargetSnapshot },
        { title: 'Save workspace', detail: targetIdentity().label, type: 'workflow', enabled: true, action: () => saveWorkspace() },
        { title: 'Capture run', detail: `${state.modules.length} modules`, type: 'workflow', enabled: state.attached, action: captureRunSnapshot },
        { title: 'Compare runs', detail: `${state.runs.length} captured`, type: 'workflow', enabled: state.runs.length >= 2, action: compareRuns },
        { title: 'Export Markdown', detail: 'Session report', type: 'workflow', enabled: true, action: exportMarkdownReport },
        { title: 'Export HTML', detail: 'Session report', type: 'workflow', enabled: true, action: exportHtmlReport },
        { title: 'Bookmark interesting object', detail: addressWithOffset() || 'No address', type: 'bookmark', enabled: Boolean(addressWithOffset()), action: () => addBookmark('interesting-object') },
        { title: 'Bookmark RWX', detail: addressWithOffset() || 'No address', type: 'bookmark', enabled: Boolean(addressWithOffset()), action: () => addBookmark('rwx') },
        { title: 'Bookmark candidate heap object', detail: addressWithOffset() || 'No address', type: 'bookmark', enabled: Boolean(addressWithOffset()), action: () => addBookmark('candidate-heap-object') },
        { title: 'Generate primitive marker', detail: state.primitiveAuto.marker || 'New controlled marker', type: 'primitive', enabled: true, action: generateControlledMarker },
        { title: 'Primitive scan before trigger', detail: el.primitiveMarkerQuery.value.trim() || 'Controlled marker', type: 'primitive', enabled: state.attached && Boolean(el.primitiveMarkerQuery.value.trim()), action: scanPrimitiveBefore },
        { title: 'Arm primitive trigger', detail: el.primitiveMarkerQuery.value.trim() || 'Controlled marker', type: 'primitive', enabled: state.attached && Boolean(el.primitiveMarkerQuery.value.trim()), action: armPrimitiveTrigger },
        { title: 'Primitive scan after trigger', detail: el.primitiveMarkerQuery.value.trim() || 'Controlled marker', type: 'primitive', enabled: state.attached && state.primitiveAuto.armed && Boolean(el.primitiveMarkerQuery.value.trim()), action: scanPrimitiveAfter },
        { title: 'Scan primitive marker', detail: el.primitiveMarkerQuery.value.trim() || 'Controlled marker', type: 'primitive', enabled: state.attached && Boolean(el.primitiveMarkerQuery.value.trim()), action: scanPrimitiveMarker },
        { title: 'Detect V8 version', detail: targetIdentity().label, type: 'primitive', enabled: state.attached, action: detectV8Intelligence },
        { title: 'Classify selected object', detail: primitiveSelectedCandidate() ? primitiveSelectedCandidate().address : 'No candidate', type: 'primitive', enabled: state.attached && Boolean(primitiveSelectedCandidate()), action: classifySelectedObject },
        { title: 'Safe write validate', detail: primitiveSelectedCandidate() ? primitiveSelectedCandidate().address : 'No candidate', type: 'primitive', enabled: state.attached && Boolean(primitiveSelectedCandidate()), action: safeWriteValidateSelected },
        { title: 'Export exploit notebook Markdown', detail: `${state.primitiveProofs.length} cells`, type: 'primitive', enabled: true, action: exportPrimitiveNotebookMarkdown },
        { title: 'Export exploit notebook HTML', detail: `${state.primitiveProofs.length} cells`, type: 'primitive', enabled: true, action: exportPrimitiveNotebookHtml },
        { title: 'Validate primitive read', detail: primitiveSelectedCandidate() ? primitiveSelectedCandidate().address : 'No candidate', type: 'primitive', enabled: Boolean(primitiveSelectedCandidate()), action: validatePrimitiveCandidateRead },
        { title: 'Analyze primitive as V8', detail: primitiveSelectedCandidate() ? primitiveSelectedCandidate().address : 'No candidate', type: 'primitive', enabled: Boolean(primitiveSelectedCandidate()), action: analyzePrimitiveCandidateV8 },
        { title: 'Export primitive proof', detail: `${state.primitiveProofs.length} proof events`, type: 'primitive', enabled: true, action: exportPrimitiveProof },
        ...el.tabButtons.map((button) => ({
            title: `Open ${button.textContent}`,
            detail: 'Tab',
            type: 'tab',
            enabled: true,
            action: () => switchTab(button.dataset.tab)
        }))
    ];
}

function paletteItem(title, detail, type, action, enabled = true) {
    return { title, detail, type, action, enabled };
}

function globalSearchItems(query) {
    const q = query.trim().toLowerCase();
    if (!q) {
        return [];
    }

    const items = [];
    const parsedAddress = parseHex(q);
    if (parsedAddress !== null) {
        const address = formatAddress(parsedAddress);
        const match = state.ranges.find((range) => rangeContains(range, address));
        items.push(paletteItem(
            `Go to ${address}`,
            match ? `${match.protection} / ${shortPath(match.filePath)}` : 'manual address',
            'address',
            () => {
                el.memAddress.value = address;
                el.memOffset.value = '0x0';
                syncSelectedRangeFromAddress();
                switchTab('inspect');
            }
        ));
    }

    state.modules
        .filter((module) => [module.name, module.base, module.end, module.path].join(' ').toLowerCase().includes(q))
        .slice(0, 10)
        .forEach((module) => {
            items.push(paletteItem(
                module.name,
                `${module.base} / ${formatBytes(module.size)} / ${module.path || 'anonymous'}`,
                'module',
                () => {
                    selectModule(module, false);
                    switchTab('modules');
                }
            ));
        });

    state.ranges
        .filter((range) => [range.base, range.end, range.protection, range.fileName, range.filePath].join(' ').toLowerCase().includes(q))
        .slice(0, 10)
        .forEach((range) => {
            items.push(paletteItem(
                `${range.base} - ${range.end}`,
                `${range.protection} / ${formatBytes(range.size)} / ${shortPath(range.filePath)}`,
                'range',
                () => {
                    selectRange(range, true);
                    switchTab('inspect');
                }
            ));
        });

    state.bookmarks
        .filter((bookmark) => [bookmark.address, bookmark.kind, bookmark.note].join(' ').toLowerCase().includes(q))
        .slice(0, 10)
        .forEach((bookmark) => {
            items.push(paletteItem(
                bookmark.address,
                `${BOOKMARK_LABELS[bookmark.kind] || bookmark.kind} / ${bookmark.note || ''}`,
                'bookmark',
                () => {
                    el.memAddress.value = bookmark.address;
                    el.memOffset.value = '0x0';
                    syncSelectedRangeFromAddress();
                    switchTab('inspect');
                }
            ));
        });

    state.history
        .filter((entry) => [entry.address, entry.note, entry.module ? entry.module.name : ''].join(' ').toLowerCase().includes(q))
        .slice(0, 10)
        .forEach((entry) => {
            items.push(paletteItem(
                `${entry.address} / ${entry.size} bytes`,
                entry.note || 'history',
                'history',
                () => {
                    el.memAddress.value = entry.address;
                    el.memOffset.value = '0x0';
                    el.memSize.value = String(entry.size);
                    syncSelectedRangeFromAddress();
                    switchTab('inspect');
                    readCurrentAddress();
                }
            ));
        });

    state.primitiveCandidates
        .filter((candidate) => [candidate.address, candidate.markerQuery, candidate.reasons.join(' '), candidate.previewAscii, candidate.previewHex].join(' ').toLowerCase().includes(q))
        .slice(0, 10)
        .forEach((candidate) => {
            items.push(paletteItem(
                `${candidate.address} / score ${candidate.score}`,
                candidate.reasons.join(', '),
                'primitive',
                () => {
                    selectPrimitiveCandidate(candidate.id);
                    switchTab('primitive');
                }
            ));
        });

    state.primitiveLeaks
        .filter((leak) => [leak.address, leak.module ? leak.module.name : '', leak.relative].join(' ').toLowerCase().includes(q))
        .slice(0, 10)
        .forEach((leak) => {
            items.push(paletteItem(
                leak.address,
                leak.module ? `${leak.module.name} + ${leak.relative || '0x0'}` : 'leak',
                'leak',
                () => {
                    el.memAddress.value = leak.address;
                    el.memOffset.value = '0x0';
                    syncSelectedRangeFromAddress();
                    switchTab('primitive');
                }
            ));
        });

    Array.from(el.logView.querySelectorAll('.log-entry'))
        .filter((row) => row.textContent.toLowerCase().includes(q))
        .slice(-10)
        .forEach((row) => {
            items.push(paletteItem(
                row.textContent.slice(0, 80),
                'System log',
                'log',
                () => switchTab('logs')
            ));
        });

    return items;
}

function buildCommandItems() {
    const query = el.commandInput.value.trim().toLowerCase();
    const commands = commandDefinitions()
        .filter((command) => command.enabled !== false)
        .filter((command) => {
            if (!query) return true;
            return [command.title, command.detail, command.type].join(' ').toLowerCase().includes(query);
        });
    return [...commands, ...globalSearchItems(query)].slice(0, 80);
}

function renderCommandPalette() {
    state.commandItems = buildCommandItems();
    state.commandIndex = Math.min(state.commandIndex, Math.max(0, state.commandItems.length - 1));
    clearNode(el.commandResults);

    if (!state.commandItems.length) {
        const placeholder = document.createElement('div');
        placeholder.className = 'placeholder';
        placeholder.textContent = 'No results.';
        el.commandResults.appendChild(placeholder);
        return;
    }

    state.commandItems.forEach((item, index) => {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = `command-row${index === state.commandIndex ? ' active' : ''}`;

        const title = document.createElement('span');
        title.className = 'command-title';
        title.textContent = item.title;

        const detail = document.createElement('span');
        detail.className = 'command-detail';
        detail.textContent = item.detail || '';

        const type = document.createElement('span');
        type.className = 'command-type';
        type.textContent = item.type || 'item';

        row.append(title, detail, type);
        row.addEventListener('mouseenter', () => {
            state.commandIndex = index;
            renderCommandPalette();
        });
        row.addEventListener('click', () => executeCommandItem(index));
        el.commandResults.appendChild(row);
    });
}

function openCommandPalette(initialQuery = '') {
    el.commandOverlay.classList.remove('hidden');
    el.commandInput.value = initialQuery;
    state.commandIndex = 0;
    renderCommandPalette();
    requestAnimationFrame(() => {
        el.commandInput.focus();
        el.commandInput.select();
    });
}

function closeCommandPalette() {
    el.commandOverlay.classList.add('hidden');
}

function executeCommandItem(index = state.commandIndex) {
    const item = state.commandItems[index];
    if (!item) {
        return;
    }
    closeCommandPalette();
    item.action();
}

function appendLabOutput(kind, payload) {
    if (el.labOutput.querySelector('.placeholder')) {
        clearNode(el.labOutput);
    }
    const row = document.createElement('pre');
    row.className = `lab-line ${kind}`;
    row.textContent = typeof payload === 'string' ? payload : JSON.stringify(payload, null, 2);
    el.labOutput.appendChild(row);
    el.labOutput.scrollTop = el.labOutput.scrollHeight;
}

function appendLabError(payload) {
    if (el.labErrors.querySelector('.placeholder')) {
        clearNode(el.labErrors);
    }
    const row = document.createElement('pre');
    row.className = 'lab-error-line';
    row.textContent = `${payload.message || 'Frida error'}\n${payload.stack || ''}`;
    el.labErrors.appendChild(row);
    el.labErrors.scrollTop = el.labErrors.scrollHeight;
}

function insertSnippetTemplate() {
    const key = el.snippetTemplate.value;
    if (!key || !SNIPPET_TEMPLATES[key]) {
        return;
    }
    const existing = el.labEditor.value.trim();
    el.labEditor.value = existing ? `${existing}\n\n${SNIPPET_TEMPLATES[key]}` : SNIPPET_TEMPLATES[key];
}

function loadLabScript() {
    const code = el.labEditor.value;
    if (!code.trim()) {
        log('Frida Lab script is empty.', 'error');
        return;
    }
    send('lab_load_script', { code });
    el.labStatus.textContent = 'Loading script...';
}

function unloadLabScript() {
    send('lab_unload_script');
}

function callLabRpc() {
    const method = el.rpcMethod.value.trim();
    if (!method) {
        log('RPC method is required.', 'error');
        return;
    }
    let args = [];
    const rawArgs = el.rpcArgs.value.trim();
    if (rawArgs) {
        try {
            args = JSON.parse(rawArgs);
        } catch (error) {
            log('RPC args must be valid JSON.', 'error');
            return;
        }
    }
    if (!Array.isArray(args)) {
        log('RPC args must be a JSON array.', 'error');
        return;
    }
    send('lab_rpc_call', { method, args });
    appendLabOutput('info', `rpc.${method}(${rawArgs || ''})`);
}

function appendCdpOutput(kind, text) {
    if (el.cdpOutput.querySelector('.placeholder')) {
        clearNode(el.cdpOutput);
    }
    const row = document.createElement('pre');
    row.className = `lab-line ${kind}`;
    row.textContent = text;
    el.cdpOutput.appendChild(row);
    el.cdpOutput.scrollTop = el.cdpOutput.scrollHeight;
}

function clearCdpOutput() {
    clearNode(el.cdpOutput);
    const ph = document.createElement('div');
    ph.className = 'placeholder';
    ph.textContent = 'Results from List targets / Run JS / Load HTML.';
    el.cdpOutput.appendChild(ph);
}

function selectedCdpWebSocketUrl() {
    const opt = el.cdpTargetSelect.selectedOptions[0];
    return opt ? opt.value.trim() : '';
}

function renderCdpTargets(data) {
    clearNode(el.cdpTargetSelect);
    state.cdpTargets = (data && data.targets) || [];
    if (!state.cdpTargets.length) {
        const opt = document.createElement('option');
        opt.value = '';
        opt.textContent = 'No page targets';
        el.cdpTargetSelect.appendChild(opt);
        el.cdpStatus.textContent = 'No targets';
        return;
    }
    state.cdpTargets.forEach((t, i) => {
        const opt = document.createElement('option');
        opt.value = t.webSocketDebuggerUrl;
        const label = t.title || t.url || 'tab';
        const url = t.url || '';
        opt.textContent = `${i}: ${label} — ${url}`;
        el.cdpTargetSelect.appendChild(opt);
    });
    el.cdpTargetSelect.selectedIndex = 0;
    el.cdpStatus.textContent = `${state.cdpTargets.length} tab(s)`;
}

function listCdpTargets() {
    const host = el.cdpHost.value.trim() || '127.0.0.1';
    const port = parseInt(el.cdpPort.value.trim(), 10) || 9222;
    el.cdpPort.value = String(port);
    send('cdp_list_targets', { host, port });
    el.cdpStatus.textContent = `Listing ${host}:${port}…`;
    appendCdpOutput('info', `cdp_list_targets → ${host}:${port}`);
}

function launchChromeDevtools() {
    const port = parseInt(el.cdpPort.value.trim(), 10) || 9222;
    el.cdpPort.value = String(port);
    const binary = el.chromeBinary.value.trim();
    const tempProfile = el.chromeTempProfile.checked;
    send('chrome_devtools_launch', { binary, port, tempProfile, userDataDir: '' });
    el.cdpStatus.textContent = `Launching Chrome on :${port}…`;
    appendCdpOutput('info', 'chrome_devtools_launch …');
}

function runCdpJs() {
    const ws = selectedCdpWebSocketUrl();
    if (!ws) {
        log('Select a Chrome target tab (list targets first).', 'error');
        notify('Select a Chrome target tab.', 'error');
        return;
    }
    const expression = el.cdpJs.value;
    if (!expression.trim()) {
        log('Enter JavaScript to evaluate in the page.', 'error');
        return;
    }
    send('cdp_evaluate_js', {
        webSocketDebuggerUrl: ws,
        expression,
        awaitPromise: el.cdpAwaitPromise.checked
    });
    appendCdpOutput('info', 'cdp_evaluate_js …');
}

function loadCdpHtml() {
    const ws = selectedCdpWebSocketUrl();
    if (!ws) {
        log('Select a Chrome target tab (list targets first).', 'error');
        notify('Select a Chrome target tab.', 'error');
        return;
    }
    const html = el.cdpHtml.value;
    if (!html.trim()) {
        log('Enter an HTML document.', 'error');
        return;
    }
    send('cdp_load_html', { webSocketDebuggerUrl: ws, html });
    appendCdpOutput('info', 'cdp_load_html …');
}

function startTrace() {
    const config = {
        mode: el.traceMode.value,
        module: el.traceModule.value.trim(),
        symbol: el.traceSymbol.value.trim(),
        address: el.traceAddress.value.trim(),
        filter: el.traceFilter.value.trim(),
        maxHooks: parseInt(el.traceMaxHooks.value, 10) || 32,
        backtrace: el.traceBacktrace.checked
    };

    if (!config.address && !config.symbol && !config.module) {
        log('Trace needs an address, symbol, or module.', 'error');
        return;
    }

    send('trace_start', { config });
    el.traceStatus.textContent = 'Starting trace...';
}

function stopTrace() {
    send('trace_stop');
}

function addTraceEvent(event) {
    state.traceEvents.unshift(event);
    state.traceEvents = state.traceEvents.slice(0, 5000);
    renderTraceTimeline();
}

function renderTraceTimeline() {
    clearNode(el.traceTimeline);
    el.timelineCount.textContent = `${state.traceEvents.length} events`;

    if (!state.traceEvents.length) {
        const placeholder = document.createElement('div');
        placeholder.className = 'placeholder';
        placeholder.textContent = 'Attach, read, hook, call, error and crash events appear here.';
        el.traceTimeline.appendChild(placeholder);
        return;
    }

    state.traceEvents.slice(0, 500).forEach((event) => {
        const row = document.createElement('div');
        row.className = `timeline-row event-${event.kind || 'trace'}`;

        const title = document.createElement('strong');
        title.textContent = `${new Date(event.ts || Date.now()).toLocaleTimeString()}  ${event.kind || 'trace'}`;

        const body = document.createElement('pre');
        body.textContent = JSON.stringify(event, null, 2);

        row.append(title, body);
        el.traceTimeline.appendChild(row);
    });
}

function exportTraceJson(events) {
    const payload = JSON.stringify(events || state.traceEvents, null, 2);
    const blob = new Blob([payload], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `kittyV8-trace-${Date.now()}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
}

function renderHexDump(payload) {
    clearNode(el.hexView);

    const hexString = payload.hex || '';
    const base = parseHex(payload.address);
    const bytesPerRow = 16;

    if (base === null || !hexString.length) {
        const placeholder = document.createElement('div');
        placeholder.className = 'placeholder';
        placeholder.textContent = 'No memory bytes returned.';
        el.hexView.appendChild(placeholder);
        return;
    }

    for (let i = 0; i < hexString.length; i += bytesPerRow * 2) {
        const rowHex = hexString.substring(i, Math.min(i + bytesPerRow * 2, hexString.length));
        const row = document.createElement('div');
        row.className = 'hex-row';

        const address = document.createElement('span');
        address.className = 'col-address';
        address.textContent = formatAddress(base + BigInt(i / 2));

        const hex = document.createElement('span');
        hex.className = 'col-hex';

        const ascii = document.createElement('span');
        ascii.className = 'col-ascii';

        let hexFormatted = '';
        let asciiFormatted = '';

        for (let j = 0; j < rowHex.length; j += 2) {
            const byte = rowHex.substring(j, j + 2);
            const code = parseInt(byte, 16);
            hexFormatted += `${byte} `;
            asciiFormatted += code >= 32 && code <= 126 ? String.fromCharCode(code) : '.';
        }

        hex.textContent = hexFormatted.trimEnd();
        ascii.textContent = asciiFormatted;
        row.append(address, hex, ascii);
        el.hexView.appendChild(row);
    }
}

function renderV8Analysis(payload) {
    clearNode(el.v8View);
    state.currentV8 = payload;
    if (payload.cageBase && !el.v8CageBase.value.trim()) {
        el.v8CageBase.value = payload.cageBase;
    }
    el.v8CurrentTarget.textContent = `${payload.address} / cage ${payload.cageBase} / ${payload.profile ? payload.profile.name : 'profile'}`;

    if (payload.error) {
        const banner = document.createElement('div');
        banner.className = 'v8-error-banner';
        banner.textContent = payload.error;
        el.v8View.appendChild(banner);
    }

    if (!payload.fields || !payload.fields.length) {
        const placeholder = document.createElement('div');
        placeholder.className = 'placeholder';
        placeholder.textContent = payload.error
            ? 'Could not read 16×32-bit V8 slots here (stale pointer, wrong cage base, or memory not readable).'
            : 'No V8 fields returned.';
        el.v8View.appendChild(placeholder);
        if (!payload.error) {
            scheduleWorkspaceSave();
        }
        return;
    }

    payload.fields.forEach((field) => {
        const row = document.createElement('div');
        row.className = 'v8-row';
        if (field.decompressed && field.decompressed.heapObjectAddress) {
            row.classList.add('followable');
        }

        const offset = document.createElement('span');
        offset.className = 'col-offset';
        offset.textContent = `+0x${field.offset.toString(16).padStart(2, '0')}`;

        const label = document.createElement('span');
        label.className = 'col-field';
        label.textContent = field.label;

        const value = document.createElement('span');
        value.className = 'col-hex';
        value.textContent = field.hex;

        const kind = document.createElement('span');
        kind.className = 'col-kind';
        const suffix = field.smiValue !== null && field.smiValue !== undefined
            ? ` = ${field.smiValue}`
            : field.decompressed
                ? ` -> ${field.decompressed.heapObjectAddress}`
                : '';
        kind.textContent = `${field.kind}: ${field.detail}${suffix}`;

        if (field.decompressed && field.decompressed.heapObjectAddress) {
            row.title = `Follow ${field.decompressed.heapObjectAddress}`;
            row.addEventListener('click', () => followV8Address(field.decompressed.heapObjectAddress));
        }

        row.append(offset, label, value, kind);
        el.v8View.appendChild(row);
    });

    addV8GraphNode(payload);
    scheduleWorkspaceSave();
}

function seedReadmeDemo(scene) {
    const demoAddress = '0x7f2a3c001240';
    const demoRanges = [
        {
            base: '0x7f2a3c000000',
            end: '0x7f2a3c200000',
            protection: 'rw-',
            size: 0x200000,
            filePath: '[heap]',
            fileName: ''
        },
        {
            base: '0x55d4e8a00000',
            end: '0x55d4e8c00000',
            protection: 'r-x',
            size: 0x200000,
            filePath: '/usr/lib/chromium/chromium',
            fileName: 'chromium'
        },
        {
            base: '0x7f2a24c00000',
            end: '0x7f2a24e00000',
            protection: 'r--',
            size: 0x200000,
            filePath: '/usr/lib/chromium/libv8.so',
            fileName: 'libv8.so'
        }
    ];

    state.attached = true;
    state.pid = 8742;
    state.processInfo = { arch: 'x64', pointerSize: 8, platform: 'linux', name: 'chromium' };
    state.ranges = demoRanges;
    state.modules = [
        {
            name: 'chromium',
            base: '0x55d4e8000000',
            end: '0x55d5a0000000',
            size: 0x12000000,
            path: '/usr/lib/chromium/chromium',
            protections: ['r-x', 'rw-']
        },
        {
            name: 'libv8.so',
            base: '0x7f2a24000000',
            end: '0x7f2a2ca00000',
            size: 0x8a00000,
            path: '/usr/lib/chromium/libv8.so',
            protections: ['r-x', 'r--']
        },
        {
            name: 'libchrome.so',
            base: '0x7f2a18000000',
            end: '0x7f2a1f800000',
            size: 0x7800000,
            path: '/usr/lib/chromium/libchrome.so',
            protections: ['r-x']
        },
        {
            name: 'libc.so.6',
            base: '0x7f2a20000000',
            end: '0x7f2a20200000',
            size: 0x200000,
            path: '/lib/x86_64-linux-gnu/libc.so.6',
            protections: ['r-x', 'r--']
        },
        {
            name: 'ld-linux-x86-64.so.2',
            base: '0x7f2a1fc00000',
            end: '0x7f2a1fe00000',
            size: 0x200000,
            path: '/lib/x86_64-linux-gnu/ld-linux-x86-64.so.2',
            protections: ['r-x']
        }
    ];

    if (el.toastRegion) {
        clearNode(el.toastRegion);
    }

    clearNode(el.procSelect);
    const proc = document.createElement('option');
    proc.value = String(state.pid);
    proc.textContent = `chromium (${state.pid})`;
    proc.selected = true;
    el.procSelect.appendChild(proc);

    el.processInfo.textContent = 'Attached • chromium • x64 • pointer compression on';
    el.targetSummary.textContent = `PID ${state.pid} • chromium`;
    el.moduleSelect.disabled = false;
    renderModules();
    el.moduleSelect.value = state.modules[0].base;

    selectRange(demoRanges[0], false);
    el.memAddress.value = demoAddress;
    el.memOffset.value = '0x0';
    el.readContext.textContent = '256 bytes • demo';
    renderSelectionSummary();

    const demoHex = (
        '48b8010000000000488945f8488b053112340012488945f0488b45f04883c008' +
        '488945e8488b45e84883780801488b4de84889cfc6080075ec31c04883c440' +
        '415dc38b0545123400128945f48b45f4c9c3'
    );
    renderHexDump({ address: demoAddress, hex: demoHex.substring(0, 512) });
    state.currentRead = { address: demoAddress, hex: demoHex.substring(0, 512) };

    if (scene === 'workbench') {
        renderSearchResults({
            pattern: '41 41 41 41',
            mode: 'hex',
            results: [
                {
                    address: '0x7f2a3c004120',
                    offset: 1040,
                    size: 4,
                    previewHex: '41 41 41 41',
                    previewAscii: 'AAAA'
                },
                {
                    address: '0x7f2a3c0188f0',
                    offset: 6336,
                    size: 4,
                    previewHex: '41 41 41 41',
                    previewAscii: 'AAAA'
                },
                {
                    address: '0x55d4e8a91c20',
                    offset: 2912,
                    size: 4,
                    previewHex: '41 41 41 41 c0 03 1a 43',
                    previewAscii: 'AAAA...C'
                }
            ]
        });
        el.searchQuery.value = '41 41 41 41';
    }

    if (scene === 'v8') {
        el.v8CageBase.value = '0x7f2a00000000';
        renderV8Analysis({
            address: demoAddress,
            cageBase: '0x7f2a00000000',
            profile: { name: 'Pointer compression' },
            fields: [
                { offset: 0, label: 'map', hex: '0x08241a43', kind: 'tagged', detail: 'HeapObject', decompressed: { heapObjectAddress: '0x7f2a3c080a80' } },
                { offset: 4, label: 'properties', hex: '0x082439c0', kind: 'tagged', detail: 'FixedArray', decompressed: { heapObjectAddress: '0x7f2a3c07c000' } },
                { offset: 8, label: 'elements', hex: '0x082475e8', kind: 'tagged', detail: 'FixedArray', decompressed: { heapObjectAddress: '0x7f2a3c090000' } },
                { offset: 12, label: 'slot0', hex: '0x00000019', kind: 'smi', detail: 'Small integer', smiValue: 12 },
                { offset: 16, label: 'slot1', hex: '0x08249910', kind: 'tagged', detail: 'JSObject', decompressed: { heapObjectAddress: '0x7f2a3c0a2140' } }
            ]
        });
    }

    if (scene === 'primitive') {
        const heapRange = demoRanges[0];
        const marker = buildPrimitiveCandidate({
            address: '0x7f2a3c004120',
            offset: 1040,
            size: 256,
            previewHex: '41 41 41 41 c0 03 1a 43',
            previewAscii: 'AAAA....C',
            range: heapRange,
            module: state.modules[1]
        }, 0);
        const readCand = buildPrimitiveCandidate({
            address: '0x7f2a3c0188f0',
            offset: 6336,
            size: 128,
            previewHex: '48 8b 05 11 22 33 12',
            previewAscii: 'H...',
            range: heapRange,
            module: state.modules[1]
        }, 1);
        state.primitiveCandidates = [marker, readCand];
        state.primitiveSelectedId = marker.id;
        state.primitiveLeaks = [{ id: 'leak-1', address: demoAddress, module: state.modules[1], range: heapRange, relative: '+0x1240' }];
        state.primitiveChecks = { leak: true, marker: true, read: true, write: false, v8: true, diff: true, trace: false };
        state.primitiveProofs = [
            { ts: Date.now() - 120000, kind: 'read', message: `Validated 8 bytes at ${marker.address} (AAAA marker intact).` },
            { ts: Date.now() - 60000, kind: 'v8', message: 'JSObject map decoded; cage base inferred 0x7f2a00000000.' },
            { ts: Date.now() - 15000, kind: 'diff', message: 'After-trigger scan: +2 candidates in rw- heap range.' }
        ];
        el.primitiveMarkerQuery.value = 'KITTY_V8_DEMO';
        setPrimitiveAutoStatus('After scan complete: 2 candidates (+2).', 'after');
        renderPrimitiveStudio();
    }

    if (scene === 'modules') {
        const v8Module = state.modules.find((module) => module.name === 'libv8.so');
        state.selectedModule = v8Module;
        renderSelectedModule();
        renderModuleList();
        el.symbolKind.value = 'symbols';
        renderModuleSymbols({
            kind: 'debug symbols',
            totalScanned: 842,
            results: [
                {
                    name: 'v8::internal::Heap::AllocateRaw',
                    address: '0x7f2a26543a10',
                    kind: 'function',
                    type: 'FUNC',
                    module: 'libv8.so',
                    offset: 0x253a10
                },
                {
                    name: 'v8::Object::Get',
                    address: '0x7f2a26481200',
                    kind: 'function',
                    type: 'FUNC',
                    module: 'libv8.so',
                    offset: 0x181200
                },
                {
                    name: 'v8::internal::Builtin_ArrayPush',
                    address: '0x7f2a26890f80',
                    kind: 'function',
                    type: 'FUNC',
                    module: 'libv8.so',
                    offset: 0x490f80
                },
                {
                    name: 'v8::String::NewFromUtf8',
                    address: '0x7f2a264b2c40',
                    kind: 'function',
                    type: 'FUNC',
                    module: 'libv8.so',
                    offset: 0x1b2c40
                },
                {
                    name: 'v8::internal::Deserializer::ReadData',
                    address: '0x7f2a26677800',
                    kind: 'function',
                    type: 'FUNC',
                    module: 'libv8.so',
                    offset: 0x377800
                }
            ]
        });
        el.aslrValue.value = '0x7f2a26543a10';
        renderAslrResolution({ relative: '+0x253a10', absolute: '0x7f2a26543a10' });
        el.functionSearchQuery.value = 'Heap::Allocate';
    }

    if (scene === 'page') {
        el.cdpJs.value = '({ href: location.href, ua: navigator.userAgent.slice(0, 40) })';
        renderCdpTargets({
            targets: [
                {
                    title: 'PoC — V8 typed array',
                    url: 'https://localhost:8443/poc.html',
                    webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/DEMO'
                },
                {
                    title: 'about:blank',
                    url: 'about:blank',
                    webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/BLANK'
                }
            ]
        });
        appendCdpOutput('info', 'cdp_list_targets → 127.0.0.1:9222');
        appendCdpOutput(
            'result',
            JSON.stringify(
                {
                    result: {
                        href: 'https://localhost:8443/poc.html',
                        ua: 'Mozilla/5.0 (Chromium demo) AppleWebKit/537.36'
                    }
                },
                null,
                2
            )
        );
    }

    renderProStatus();
    updateActionState();
    switchTab(scene);
    log('Readme demo data loaded (synthetic, for documentation screenshots).', 'info');
}

ws.onopen = () => {
    setStatus('Connected', 'connected');
    log('Connected to KittyV8 backend.', 'success');
    const scene = readmeDemoScene();
    if (scene) {
        seedReadmeDemo(scene);
        return;
    }
    send('list_processes');
};

ws.onclose = () => {
    setStatus('Disconnected', 'disconnected');
    state.attached = false;
    state.labLoaded = false;
    state.traceRunning = false;
    state.snapshotPending = false;
    el.btnRefreshRanges.textContent = 'Snapshot';
    updateActionState();
    renderProStatus();
    log('Disconnected from backend.', 'error');
    notify('Disconnected from backend.', 'error');
};

ws.onerror = () => {
    log('WebSocket error. Check that KittyV8 core (interfaces/kittyv8/core.py) is running.', 'error');
    notify('WebSocket error. Is KittyV8 running? (./kittyv8 or core.py)', 'error');
};

ws.onmessage = (event) => {
    const message = JSON.parse(event.data);

    if (message.type === 'error') {
        log(message.message, 'error');
        notify(message.message, 'error');
        if (state.snapshotPending) {
            setSnapshotPending(false);
        }
        return;
    }

    if (message.type === 'processes') {
        state.processes = message.data || [];
        renderProcesses(state.processes);
        const rendererCount = state.processes.filter((process) => process.isRenderer).length;
        log(`Found ${state.processes.length} browser-like processes (${rendererCount} renderer${rendererCount > 1 ? 's' : ''}).`);
        return;
    }

    if (message.type === 'attached') {
        state.attached = true;
        state.pid = message.pid;
        el.btnAttach.textContent = 'Attached';
        el.btnAttach.disabled = true;
        updateActionState();
        renderProStatus();
        log(`Attached to PID ${message.pid}.`, 'success');
        return;
    }

    if (message.type === 'process_info') {
        state.processInfo = message.data;
        renderProcessInfo();
        return;
    }

    if (message.type === 'modules') {
        state.modules = message.data || [];
        renderModules();
        log(`Loaded ${state.modules.length} modules.`);
        return;
    }

    if (message.type === 'v8_profiles') {
        state.v8Profiles = message.data || [];
        renderV8Profiles();
        log(`Loaded ${state.v8Profiles.length} V8 profiles.`);
        return;
    }

    if (message.type === 'ranges') {
        state.ranges = message.data || [];
        if (addressWithOffset()) {
            syncSelectedRangeFromAddress();
        }
        if (!state.selectedRange && state.ranges.length) {
            selectRange(preferredRange(), true);
        } else {
            renderSelectedRange();
            renderRanges();
            renderSelectionSummary();
            renderV8TargetSummary();
        }
        updateActionState();
        log(`Loaded ${state.ranges.length} readable ranges.`);
        if (state.snapshotPending) {
            notify(`Snapshot loaded: ${state.modules.length} modules, ${state.ranges.length} ranges.`, 'success');
            setSnapshotPending(false);
        }
        return;
    }

    if (message.type === 'memory_data') {
        const payload = message.data;
        state.currentRead = payload;
        state.lastAddress = payload.address;
        el.memAddress.value = payload.address;
        renderReadContext(payload);
        renderHexDump(payload);
        addHistoryEntry(payload);
        const selected = primitiveSelectedCandidate();
        if (selected && normalizeAddress(selected.address) === normalizeAddress(payload.address)) {
            state.primitiveChecks.read = true;
            recordPrimitiveProof('read', `Read returned ${payload.size} bytes from ${payload.address}`, {
                address: payload.address,
                size: payload.size,
                range: payload.range
            });
        }
        updateActionState();
        log(`Read ${payload.size} bytes from ${payload.address}.`, 'success');
        return;
    }

    if (message.type === 'memory_search_results') {
        renderSearchResults(message.data);
        switchTab('workbench');
        log(`Search returned ${(message.data.results || []).length} matches.`, 'success');
        return;
    }

    if (message.type === 'primitive_scan_results') {
        renderPrimitiveScanResults(message.data);
        switchTab('primitive');
        return;
    }

    if (message.type === 'v8_detection') {
        appendPrimitiveIntel('V8 Detection', message.data);
        notify(`V8 detection: ${message.data.version || message.data.engine || 'unknown version'}.`, 'success');
        log(`V8 detection completed (${message.data.version || 'unknown version'}).`, 'success');
        return;
    }

    if (message.type === 'object_classification') {
        const bestEntry = message.data.best || {};
        const best = bestEntry.classification || {};
        const bestErr = bestEntry.error;
        appendPrimitiveIntel('Object Classification', message.data);
        if (best.type && !bestErr && (best.confidence || 0) > 0) {
            state.primitiveChecks.v8 = true;
            recordPrimitiveProof('v8', `Object classified as ${best.type} (${best.confidence || 0}% confidence)`, {
                address: message.data.address,
                best
            });
        }
        notify(`Object classification: ${best.type || 'unknown'}.`, best.type ? 'success' : 'info');
        return;
    }

    if (message.type === 'safe_write_result') {
        const result = message.data;
        appendPrimitiveIntel('Safe Write Result', result);
        if (result.confirmed) {
            state.primitiveChecks.write = true;
            recordPrimitiveProof('write', `Safe write confirmed at ${result.address}`, result);
            notify('Safe write confirmed and restored.', 'success');
        } else {
            recordPrimitiveProof('write', `Safe write was not confirmed at ${result.address}`, result);
            notify('Safe write was not confirmed.', 'error');
        }
        renderPrimitiveStudio();
        return;
    }

    if (message.type === 'module_symbols') {
        renderModuleSymbols(message.data);
        switchTab('modules');
        log(`Loaded ${(message.data.results || []).length} ${message.data.kind}.`, 'success');
        return;
    }

    if (message.type === 'function_search_results') {
        renderFunctionSearchResults(message.data);
        switchTab('modules');
        log(`Function search returned ${(message.data.results || []).length} results.`, 'success');
        return;
    }

    if (message.type === 'aslr_resolution') {
        renderAslrResolution(message.data);
        switchTab('modules');
        log(`Resolved ${message.data.relative}.`, 'success');
        return;
    }

    if (message.type === 'lab_status') {
        state.labLoaded = Boolean(message.data.loaded);
        el.labStatus.textContent = message.data.message || (state.labLoaded ? 'Script loaded' : 'No script loaded');
        appendLabOutput('info', el.labStatus.textContent);
        updateActionState();
        return;
    }

    if (message.type === 'lab_message') {
        appendLabOutput('message', message.data.payload);
        return;
    }

    if (message.type === 'lab_error') {
        appendLabError(message.data);
        log(message.data.message || 'Frida Lab error', 'error');
        return;
    }

    if (message.type === 'lab_rpc_result') {
        appendLabOutput('result', message.data);
        return;
    }

    if (message.type === 'trace_status') {
        state.traceRunning = Boolean(message.data.running);
        el.traceStatus.textContent = message.data.message || (state.traceRunning ? 'Running' : 'Idle');
        updateActionState();
        return;
    }

    if (message.type === 'trace_event') {
        addTraceEvent(message.data);
        if (['hook', 'call', 'breakpoint'].includes(message.data.kind)) {
            state.primitiveChecks.trace = true;
            recordPrimitiveProof('trace', message.data.message || message.data.kind, message.data);
        }
        if (message.data.kind === 'error' || message.data.kind === 'crash') {
            log(message.data.message || message.data.kind, 'error');
        }
        return;
    }

    if (message.type === 'trace_export') {
        exportTraceJson(message.data.events || []);
        return;
    }

    if (message.type === 'chrome_launch_result') {
        const d = message.data || {};
        switchTab('page');
        if (!d.ok) {
            appendCdpOutput('error', d.error || 'Chrome launch failed');
            el.cdpStatus.textContent = 'Launch failed';
            log(d.error || 'Chrome launch failed', 'error');
            notify(d.error || 'Launch failed', 'error');
            return;
        }
        const parts = (d.args || []).map((a) => (/\s/.test(String(a)) ? JSON.stringify(a) : a));
        appendCdpOutput(
            'result',
            `Started:\n${parts.join(' ')}\n\nuser-data-dir: ${d.userDataDir || '(default profile)'}`
        );
        el.cdpStatus.textContent = `Chrome CDP :${d.port}`;
        log(`Chrome started (${d.binary}). List targets when ready.`, 'success');
        window.setTimeout(() => {
            send('list_processes');
            log('Refreshing process list (after Chrome launch)…', 'info');
        }, 500);
        return;
    }

    if (message.type === 'cdp_targets') {
        const d = message.data || {};
        renderCdpTargets(d);
        switchTab('page');
        const n = (d.targets || []).length;
        log(`CDP: ${n} page target(s).`, n ? 'success' : 'info');
        if (d.rawCount != null && d.rawCount > n) {
            appendCdpOutput('info', `DevTools returned ${d.rawCount} target(s); ${n} listed as page tabs (others: browser, workers, etc.).`);
        }
        return;
    }

    if (message.type === 'cdp_result') {
        const d = message.data || {};
        if (d.ok) {
            appendCdpOutput('result', JSON.stringify(d.result, null, 2));
            log('CDP completed.', 'success');
        } else {
            appendCdpOutput('error', d.error || 'CDP error');
            log(d.error || 'CDP error', 'error');
            notify(d.error || 'CDP error', 'error');
        }
        switchTab('page');
        return;
    }

    if (message.type === 'v8_analysis') {
        renderV8Analysis(message.data);
        const selected = primitiveSelectedCandidate();
        if (
            !message.data.error
            && selected
            && normalizeAddress(selected.address) === normalizeAddress(message.data.address)
        ) {
            state.primitiveChecks.v8 = true;
            recordPrimitiveProof('v8', `V8 decode succeeded for ${message.data.address}`, {
                address: message.data.address,
                cageBase: message.data.cageBase,
                profile: message.data.profile ? message.data.profile.name : ''
            });
        }
        switchTab('v8');
        if (message.data.error) {
            log(message.data.error, 'error');
            notify(message.data.error, 'error');
        } else {
            log(`Decoded 16 V8-style 32-bit slots at ${message.data.address}.`, 'success');
        }
        return;
    }
};

el.tabButtons.forEach((button) => {
    button.addEventListener('click', () => switchTab(button.dataset.tab));
});

el.btnRefreshProcs.addEventListener('click', () => {
    send('list_processes');
    log('Refreshing process list...');
});

el.procSelect.addEventListener('change', () => {
    renderProcessSelectionHint();
    updateActionState();
});

el.btnAttach.addEventListener('click', () => {
    const pid = parseInt(el.procSelect.value, 10);
    if (!pid) {
        log('Select a process first.', 'error');
        return;
    }

    const selected = selectedProcessFromSelect();
    send('attach', { pid });
    log(`Attaching to PID ${pid}${selected ? ` (${selected.roleLabel || selected.role || 'process'})` : ''}...`);
});

el.btnRefreshRanges.addEventListener('click', requestTargetSnapshot);

el.moduleSelect.addEventListener('change', () => {
    const base = el.moduleSelect.value;
    if (!base) {
        return;
    }

    const module = state.modules.find((item) => item.base === base);
    if (module) {
        selectModule(module, true);
    }
});

el.rangeSearch.addEventListener('input', renderRanges);
el.rangeProtection.addEventListener('change', renderRanges);
el.memAddress.addEventListener('change', () => {
    syncSelectedRangeFromAddress();
    updateActionState();
});
el.memOffset.addEventListener('change', () => {
    renderSelectionSummary();
    renderV8TargetSummary();
    updateActionState();
});
el.moduleSearch.addEventListener('input', renderModuleList);

el.btnUseRangeStart.addEventListener('click', () => {
    if (!state.selectedRange) {
        return;
    }

    el.memAddress.value = formatAddress(state.selectedRange.base);
    el.memOffset.value = '0x0';
    readCurrentAddress();
});

el.btnPrevChunk.addEventListener('click', () => moveChunk('prev'));
el.btnNextChunk.addEventListener('click', () => moveChunk('next'));
el.btnReadMem.addEventListener('click', readCurrentAddress);
el.btnAnalyzeV8.addEventListener('click', analyzeCurrentAddress);
el.btnV8AnalyzeCurrent.addEventListener('click', analyzeCurrentAddress);
el.btnV8InferCage.addEventListener('click', inferCurrentCageBase);
el.btnImportLeak.addEventListener('click', importLeakAddresses);
el.btnClearV8Graph.addEventListener('click', () => {
    state.v8Graph = [];
    renderV8Graph();
});
el.v8ProfileSelect.addEventListener('change', renderV8ProfileInfo);
el.btnCopyAddress.addEventListener('click', copyCurrentAddress);
el.btnCopyBytes.addEventListener('click', copyCurrentBytes);
el.btnCopyJs.addEventListener('click', () => copyText(jsSnippetForCurrentRead(), 'JS snippet'));
el.btnCopyPython.addEventListener('click', () => copyText(pythonSnippetForCurrentRead(), 'Python snippet'));
el.btnSearchMemory.addEventListener('click', searchMemory);
el.searchQuery.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
        searchMemory();
    }
});
el.btnSnapshotA.addEventListener('click', () => captureSnapshot('a'));
el.btnSnapshotB.addEventListener('click', () => captureSnapshot('b'));
el.btnDiffSnapshots.addEventListener('click', diffSnapshots);
el.btnLoadSymbols.addEventListener('click', loadModuleSymbols);
el.symbolQuery.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
        loadModuleSymbols();
    }
});
el.btnSearchFunctions.addEventListener('click', searchFunctions);
el.functionSearchQuery.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
        searchFunctions();
    }
});
el.btnResolveAslr.addEventListener('click', resolveAslr);
el.btnInsertTemplate.addEventListener('click', insertSnippetTemplate);
el.btnLoadLabScript.addEventListener('click', loadLabScript);
el.btnUnloadLabScript.addEventListener('click', unloadLabScript);
el.btnCallRpc.addEventListener('click', callLabRpc);
el.rpcArgs.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
        callLabRpc();
    }
});
el.rpcMethod.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
        callLabRpc();
    }
});
el.btnClearLabOutput.addEventListener('click', () => {
    clearNode(el.labOutput);
    clearNode(el.labErrors);

    const outputPlaceholder = document.createElement('div');
    outputPlaceholder.className = 'placeholder';
    outputPlaceholder.textContent = 'RPC results and script messages appear here.';
    el.labOutput.appendChild(outputPlaceholder);

    const errorPlaceholder = document.createElement('div');
    errorPlaceholder.className = 'placeholder';
    errorPlaceholder.textContent = 'Frida stack traces appear here.';
    el.labErrors.appendChild(errorPlaceholder);
});
el.btnStartTrace.addEventListener('click', startTrace);
el.btnStopTrace.addEventListener('click', stopTrace);
el.btnExportTrace.addEventListener('click', () => send('trace_export'));
el.btnClearTrace.addEventListener('click', () => {
    state.traceEvents = [];
    renderTraceTimeline();
});
el.btnCdpList.addEventListener('click', listCdpTargets);
el.btnChromeLaunch.addEventListener('click', launchChromeDevtools);
el.btnCdpEval.addEventListener('click', runCdpJs);
el.btnCdpHtml.addEventListener('click', loadCdpHtml);
el.btnCdpClear.addEventListener('click', clearCdpOutput);
el.btnCommandPalette.addEventListener('click', () => openCommandPalette());
el.commandInput.addEventListener('input', () => {
    state.commandIndex = 0;
    renderCommandPalette();
});
el.commandInput.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
        event.preventDefault();
        closeCommandPalette();
        return;
    }
    if (event.key === 'ArrowDown') {
        event.preventDefault();
        state.commandIndex = Math.min(state.commandIndex + 1, Math.max(0, state.commandItems.length - 1));
        renderCommandPalette();
        return;
    }
    if (event.key === 'ArrowUp') {
        event.preventDefault();
        state.commandIndex = Math.max(0, state.commandIndex - 1);
        renderCommandPalette();
        return;
    }
    if (event.key === 'Enter') {
        event.preventDefault();
        executeCommandItem();
    }
});
el.commandOverlay.addEventListener('click', (event) => {
    if (event.target === el.commandOverlay) {
        closeCommandPalette();
    }
});
document.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        openCommandPalette();
        return;
    }
    if (!el.commandOverlay.classList.contains('hidden') || isTypingTarget(event.target) || event.altKey || event.ctrlKey || event.metaKey) {
        return;
    }
    if (event.key.toLowerCase() === 'r') {
        event.preventDefault();
        readCurrentAddress();
    } else if (event.key.toLowerCase() === 'n') {
        event.preventDefault();
        moveChunk('next');
    } else if (event.key.toLowerCase() === 'p') {
        event.preventDefault();
        moveChunk('prev');
    } else if (event.key.toLowerCase() === 'a') {
        event.preventDefault();
        analyzeCurrentAddress();
    }
});
el.btnSaveWorkspace.addEventListener('click', () => saveWorkspace());
el.btnLoadWorkspace.addEventListener('click', () => loadWorkspaceForTarget());
el.btnCaptureRun.addEventListener('click', captureRunSnapshot);
el.btnCompareRuns.addEventListener('click', compareRuns);
el.btnExportMarkdown.addEventListener('click', exportMarkdownReport);
el.btnExportHtml.addEventListener('click', exportHtmlReport);
el.btnAddBookmark.addEventListener('click', () => addBookmark());
el.workspaceName.addEventListener('input', scheduleWorkspaceSave);
el.labEditor.addEventListener('input', scheduleWorkspaceSave);
el.btnGenerateMarker.addEventListener('click', generateControlledMarker);
el.btnScanBefore.addEventListener('click', scanPrimitiveBefore);
el.btnArmTrigger.addEventListener('click', armPrimitiveTrigger);
el.btnScanAfter.addEventListener('click', scanPrimitiveAfter);
el.btnPrimitiveScan.addEventListener('click', () => scanPrimitiveMarker());
el.primitiveMarkerQuery.addEventListener('input', updateActionState);
el.primitiveMarkerQuery.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
        scanPrimitiveMarker();
    }
});
el.primitiveLeakInput.addEventListener('input', updateActionState);
el.primitiveLeakInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
        addPrimitiveLeak();
    }
});
el.btnAddLeak.addEventListener('click', () => addPrimitiveLeak());
el.btnUseCurrentLeak.addEventListener('click', () => addPrimitiveLeak(addressWithOffset()));
el.btnValidateCandidateRead.addEventListener('click', validatePrimitiveCandidateRead);
el.btnAnalyzeCandidateV8.addEventListener('click', analyzePrimitiveCandidateV8);
el.btnBookmarkCandidate.addEventListener('click', bookmarkPrimitiveCandidate);
el.btnDetectV8.addEventListener('click', detectV8Intelligence);
el.btnClassifyObject.addEventListener('click', classifySelectedObject);
el.safeWritePattern.addEventListener('input', updateActionState);
el.btnSafeWriteValidate.addEventListener('click', safeWriteValidateSelected);
el.btnExportPrimitiveProof.addEventListener('click', exportPrimitiveProof);
el.btnExportNotebookMd.addEventListener('click', exportPrimitiveNotebookMarkdown);
el.btnExportNotebookHtml.addEventListener('click', exportPrimitiveNotebookHtml);

el.btnClearLog.addEventListener('click', () => {
    clearNode(el.logView);
});

el.labEditor.value = SNIPPET_TEMPLATES.readPointer;
loadUiPreferences();
initResizableLayouts();
renderV8Profiles();
renderV8Graph();
renderTraceTimeline();
renderBookmarks();
renderPrimitiveStudio();
renderRunComparison();
renderSelectedModule();
renderSelectionSummary();
renderV8TargetSummary();
renderSnapshots();
renderHistory();
updateActionState();
renderProStatus();

const persistedTab = localStorage.getItem(STORAGE_KEYS.activeTab);
if (!readmeDemoScene() && persistedTab && el.tabButtons.some((button) => button.dataset.tab === persistedTab)) {
    switchTab(persistedTab);
}
