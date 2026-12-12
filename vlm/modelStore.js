/**
 * modelStore.js — explicit, cancellable model downloads.
 *
 * Settings can download temporary buffers for the worker via downloadToMemory().
 * For persistent downloads, download() streams the files straight
 * into the Cache Storage bucket Transformers.js reads ('transformers-cache'),
 * under the same URLs it would use, so the worker can then load the model with
 * the network switched off.
 *
 * What "downloaded" means is derived from Cache Storage every time it is asked:
 * a model counts only when every file its device needs is present. An entry is
 * written only after its whole body arrived and its byte count matched the
 * repository listing, so a half-finished file never exists, and a model with
 * some files missing is simply "not downloaded" (the next download resumes at
 * the first missing file).
 */

import {
    HF_HOST, MODEL_CACHE_NAME, RUNTIME_FILE, runtimeFileFor,
    listModels, getModel, registerModel, modelFileUrl, modelUrlPrefix,
    resolvePlan, estimatedBytes, assessFit, isMobileDevice, formatBytes, downloadTimeRemaining,
} from './modelCatalog.js?v=3';
import { listModelFolder, readModelFolder, writeModelFolder, removeModelFolderFiles } from './localModelFolder.js';

const CHANNEL_NAME = 'tds-vlm-models';
const LOCK_PREFIX = 'tds-vlm-download:';
const INTENT_KEY = 'tdsVlmDownloadIntent';
const PERSIST_KEY = 'tdsVlmPersistAsked';
/** Contract: at most four progress events per second while downloading. */
export const PROGRESS_INTERVAL_MS = 250;
/** A download interrupted by navigation resumes on the next page if it was active this recently. */
const INTENT_TTL_MS = 10 * 60 * 1000;
const MODEL_URL_RE = /^https:\/\/huggingface\.co\/([^/]+\/[^/]+)\/resolve\/main\/(.+)$/;

class DownloadCancelled extends Error {
    constructor() { super('Download cancelled'); this.name = 'AbortError'; }
}

class DownloadPaused extends Error {
    constructor() { super('Download paused'); this.name = 'AbortError'; }
}

class ModelStorageError extends Error {
    constructor(message, details = {}) {
        super(message);
        this.details = details;
    }
}

function safe(fn, fallback = null) { try { return fn(); } catch (_) { return fallback; } }

/**
 * @param {object} [env]  Injection points for tests; every field defaults to the browser global.
 */
export function createModelStore(env = {}) {
    const root = env.root ?? globalThis;
    const nav = env.navigator ?? root.navigator;
    const doFetch = env.fetch ?? ((...args) => root.fetch(...args));
    const cacheStorage = () => env.caches ?? safe(() => root.caches);
    const storage = env.localStorage ?? (root.document ? safe(() => root.localStorage) : null);
    const runtimeFile = env.runtimeFile ?? RUNTIME_FILE;
    const now = env.now ?? (() => Date.now());
    const setTimer = env.setTimeout ?? ((fn, ms) => globalThis.setTimeout(fn, ms));
    const clearTimer = env.clearTimeout ?? (id => globalThis.clearTimeout(id));

    /** modelId → { controller, loaded, total, promise, written: string[] } for downloads running in this page. */
    const jobs = new Map();
    const pendingLocks = new Map();
    const folderDeletions = new Set();
    /** modelId → { loaded, total } for downloads running in another tab. */
    const remote = new Map();
    /** modelId → last failure message, shown in settings until the next attempt. */
    const failures = new Map();
    const folderFailures = new Map();
    let folder = null;
    /** modelId → { time, timer, pending } for throttling progress events. */
    const throttle = new Map();
    /** url → bytes, valid until the entry is deleted. */
    const sizes = new Map();
    let deviceClassPromise = null;
    let devicePreference = safe(() => storage?.getItem('vlmComputeDevice'));
    if (devicePreference !== 'cpu' && devicePreference !== 'gpu') devicePreference = 'auto';
    let unloading = false;

    // Only real pages (or tests that inject one) open a channel; a bare Node import must not hold one open.
    const channel = safe(() => {
        const Channel = env.BroadcastChannel ?? (root.document ? root.BroadcastChannel : null);
        return Channel ? new Channel(CHANNEL_NAME) : null;
    });

    // ── Events ──────────────────────────────────────────────────────────────

    function dispatch(detail) {
        const target = env.eventTarget ?? root;
        if (typeof target?.dispatchEvent !== 'function' || typeof root.CustomEvent !== 'function') return;
        target.dispatchEvent(new root.CustomEvent('vlm-model-state', { detail }));
    }

    /** Dispatch on this page and, for download states, mirror to other tabs of the origin. */
    function publish(detail, { broadcast = true } = {}) {
        dispatch(detail);
        if (broadcast) safe(() => channel?.postMessage({ type: 'state', detail }));
    }

    /** Announce a state. Progress ticks are throttled; every other change goes out at once. */
    function announce(detail, options = {}) {
        const key = detail.modelId;
        const slot = throttle.get(key) ?? { time: -Infinity, timer: null, pending: null };
        throttle.set(key, slot);
        const isTick = detail.state === 'downloading' && !options.force;
        if (!isTick) {
            if (slot.timer !== null) clearTimer(slot.timer);
            slot.timer = null; slot.pending = null;
            if (detail.state === 'downloading') slot.time = now();
            publish(detail, options);
            return;
        }
        const wait = PROGRESS_INTERVAL_MS - (now() - slot.time);
        if (wait <= 0 && slot.timer === null) {
            slot.time = now();
            publish(detail, options);
            return;
        }
        slot.pending = detail;
        if (slot.timer === null) {
            slot.timer = setTimer(() => {
                slot.timer = null;
                const latest = slot.pending; slot.pending = null;
                if (!latest) return;
                slot.time = now();
                publish(latest, options);
            }, Math.max(0, wait));
        }
    }

    if (channel) {
        channel.onmessage = (event) => {
            const data = event.data ?? {};
            if (data.type === 'cancel' || data.type === 'pause') {
                const job = jobs.get(data.modelId);
                if (job && !job.folder) job.controller.abort(data.type === 'pause' ? new DownloadPaused() : new DownloadCancelled());
                return;
            }
            if (data.type !== 'state' || !data.detail?.modelId) return;
            const { modelId, state, loaded, total, bytesPerSecond, message, storageBlocked, diagnostics, paused, cancelled, copying } = data.detail;
            if (state === 'downloading') remote.set(modelId, { loaded: loaded ?? 0, total: total ?? 0, bytesPerSecond, copying });
            else {
                remote.delete(modelId);
                invalidate(modelId);
                if ((message || paused || cancelled) && state === 'not-downloaded') failures.set(modelId, { message, storageBlocked, diagnostics, paused, cancelled, copying }); else failures.delete(modelId);
            }
            dispatch(data.detail);
        };
    }
    safe(() => root.addEventListener?.('pagehide', () => { unloading = true; }));
    safe(() => root.addEventListener?.('pageshow', () => { unloading = false; }));

    // ── Cache inspection ────────────────────────────────────────────────────

    async function openCache(create = false) {
        const storageApi = cacheStorage();
        if (!storageApi) return null;
        try {
            if (!create && !(await storageApi.has(MODEL_CACHE_NAME))) return null;
            return await storageApi.open(MODEL_CACHE_NAME);
        } catch (error) {
            if (create) throw new ModelStorageError('Could not open Browser Cache.', { stage: 'Open cache', errorName: error.name, browserMessage: error.message });
            return null;
        }
    }

    /** modelId → Map(path → url) for everything cached from the model host. */
    async function index() {
        const byModel = new Map();
        const cache = await openCache();
        if (!cache) return byModel;
        let requests = [];
        try { requests = await cache.keys(); } catch (_) { return byModel; }
        for (const request of requests) {
            const url = typeof request === 'string' ? request : request.url;
            const match = MODEL_URL_RE.exec(url);
            if (!match) continue;
            const files = byModel.get(match[1]) ?? new Map();
            files.set(decodeURIComponent(match[2]), url);
            byModel.set(match[1], files);
        }
        return byModel;
    }

    function invalidate(modelId) {
        const prefix = modelUrlPrefix(modelId);
        for (const url of sizes.keys()) if (url.startsWith(prefix)) sizes.delete(url);
    }

    async function entrySize(cache, url) {
        if (sizes.has(url)) return sizes.get(url);
        let size = 0;
        try {
            const response = await cache.match(url);
            if (response) {
                const header = response.headers.get('Content-Length');
                // A Content-Length stored with a compressed transfer describes the wire size, not the body.
                if (header && !response.headers.get('Content-Encoding')) size = parseInt(header, 10) || 0;
                else size = (await response.blob()).size;
            }
        } catch (_) { /* unreadable entry counts as zero */ }
        sizes.set(url, size);
        return size;
    }

    function deviceClass() {
        if (devicePreference === 'cpu') return Promise.resolve('wasm');
        deviceClassPromise ??= (async () => {
            if (env.deviceClass) return env.deviceClass;
            const gpu = nav?.gpu;
            if (!gpu) return 'wasm';
            try {
                const adapter = await Promise.race([
                    gpu.requestAdapter(),
                    new Promise((_, reject) => setTimer(() => reject(new Error('timeout')), 3000)),
                ]);
                if (!adapter) return 'wasm';
                return adapter.features?.has?.('shader-f16') ? 'webgpu-f16' : 'webgpu';
            } catch (_) { return 'wasm'; }
        })();
        return deviceClassPromise;
    }

    function setDevicePreference(value) {
        devicePreference = value === 'cpu' || value === 'gpu' ? value : 'auto';
        safe(() => storage?.setItem('vlmComputeDevice', devicePreference));
    }

    async function validateDevice() {
        const requireGpu = devicePreference === 'gpu';
        const selected = await deviceClass();
        if (requireGpu && selected === 'wasm') {
            const error = new Error('WebGPU is unavailable in this browser. Choose Auto or CPU in Compute Device.');
            error.code = 'webgpu-unavailable';
            throw error;
        }
        return selected;
    }

    /**
     * Which cached files this device would load for a model.
     * `complete` is the single definition of "downloaded".
     */
    async function resolve(modelId, forClass = null, cachedIndex = null) {
        const model = getModel(modelId);
        const cls = forClass ?? await deviceClass();
        const files = (cachedIndex ?? await index()).get(modelId) ?? new Map();
        const plan = model ? resolvePlan(model, new Set(files.keys()), cls) : { complete: false, dtype: {}, files: [], missing: [] };
        return { ...plan, modelId, deviceClass: cls, device: cls === 'wasm' ? 'wasm' : 'webgpu', cachedFiles: files };
    }

    async function resolveFolder(modelId, forClass = null, directory = folder) {
        const cls = forClass ?? await deviceClass();
        const files = await listModelFolder(directory, modelId);
        const plan = resolvePlan(getModel(modelId), files.keys(), cls);
        return { ...plan, modelId, deviceClass: cls, device: cls === 'wasm' ? 'wasm' : 'webgpu', folder: directory, folderFiles: files };
    }

    function setFolder(directory) {
        if (directory?.kind !== 'directory') throw new Error('Select a models folder first.');
        if (folderDeletions.size) throw new Error('Wait for local file deletion to finish before changing folders.');
        if ([...jobs.values()].some(job => job.folder)) throw new Error('Wait for the current folder download or cancel it first.');
        folder = directory;
        folderFailures.clear();
    }

    async function lockHeld(modelId) {
        try {
            const state = await nav?.locks?.query?.();
            return !!state?.held?.some(lock => lock.name === LOCK_PREFIX + modelId);
        } catch (_) { return false; }
    }

    async function status(modelId, { localFolder = false } = {}) {
        if (jobs.has(modelId)) return 'downloading';
        if (localFolder) return (await resolveFolder(modelId)).complete ? 'downloaded' : 'not-downloaded';
        if (await lockHeld(modelId)) return 'downloading';
        remote.delete(modelId);
        if ((await resolve(modelId)).complete) return 'downloaded';
        const inFolder = folder && await resolveFolder(modelId).then(plan => plan.complete, () => false);
        return inFolder ? 'downloaded' : 'not-downloaded';
    }

    function progress(modelId) {
        const job = jobs.get(modelId);
        if (job) return { loaded: job.loaded, total: job.total, bytesPerSecond: job.bytesPerSecond, ...(job.copying ? { copying: true } : {}) };
        const other = remote.get(modelId);
        return other ? { ...other } : null;
    }

    /** Everything the settings row needs for one model, from one cache snapshot. */
    async function inspect(modelId, cachedIndex = null, held = null) {
        const model = getModel(modelId);
        const cls = await deviceClass();
        const snapshot = cachedIndex ?? await index();
        const plan = await resolve(modelId, cls, snapshot);
        const cache = plan.cachedFiles.size ? await openCache() : null;
        let cachedBytes = 0;
        if (cache) for (const url of plan.cachedFiles.values()) cachedBytes += await entrySize(cache, url);
        const downloading = (!!jobs.get(modelId) && !jobs.get(modelId).folder) || (held ? held.has(modelId) : await lockHeld(modelId));
        return {
            modelId,
            state: downloading ? 'downloading' : plan.complete ? 'downloaded' : 'not-downloaded',
            progress: progress(modelId),
            cachedBytes,
            fileCount: plan.cachedFiles.size,
            partial: !plan.complete && plan.cachedFiles.size > 0,
            dtype: plan.dtype,
            deviceClass: cls,
            estimate: estimatedBytes(model, cls),
            unavailable: model?.unavailable ?? null,
            message: failures.get(modelId)?.message ?? null,
            storageBlocked: failures.get(modelId)?.storageBlocked ?? false,
            diagnostics: failures.get(modelId)?.diagnostics ?? null,
            paused: !!failures.get(modelId)?.paused, cancelled: !!failures.get(modelId)?.cancelled, copying: !!failures.get(modelId)?.copying,
        };
    }

    async function inspectAll() {
        const snapshot = await index();
        const held = new Set();
        try {
            const state = await nav?.locks?.query?.();
            for (const lock of state?.held ?? []) if (lock.name.startsWith(LOCK_PREFIX)) held.add(lock.name.slice(LOCK_PREFIX.length));
        } catch (_) { /* no Web Locks: only this page's downloads are visible */ }
        const known = new Set(listModels().map(model => model.id));
        const rows = [];
        for (const model of listModels()) rows.push(await inspect(model.id, snapshot, held));
        const others = [];
        const cache = snapshot.size ? await openCache() : null;
        for (const [modelId, files] of snapshot) {
            if (known.has(modelId)) continue;
            let bytes = 0;
            if (cache) for (const url of files.values()) bytes += await entrySize(cache, url);
            others.push({ modelId, cachedBytes: bytes, fileCount: files.size });
        }
        return { models: rows, others };
    }

    async function inspectFolder() {
        return Promise.all(listModels().map(async model => {
            const modelId = model.id;
            const plan = await resolveFolder(modelId);
            const failure = folderFailures.get(modelId);
            const downloading = !!jobs.get(modelId)?.folder;
            return {
                modelId, state: downloading ? 'downloading' : plan.complete ? 'downloaded' : 'not-downloaded',
                progress: downloading ? progress(modelId) : null,
                cachedBytes: [...plan.folderFiles.values()].reduce((total, size) => total + size, 0),
                estimate: estimatedBytes(model, plan.deviceClass), partial: !plan.complete && plan.folderFiles.size > 0,
                message: failure?.message, storageBlocked: failure?.storageBlocked, diagnostics: failure?.diagnostics,
                paused: !!failure?.paused, cancelled: !!failure?.cancelled, copying: !!failure?.copying,
            };
        }));
    }

    async function storageInfo() {
        let usage = null, quota = null, persisted = null;
        try { ({ usage = null, quota = null } = (await nav?.storage?.estimate?.()) ?? {}); } catch (_) { /* unavailable */ }
        try { persisted = (await nav?.storage?.persisted?.()) ?? null; } catch (_) { /* unavailable */ }
        return { usage, quota, persisted, free: usage != null && quota != null ? Math.max(0, quota - usage) : null };
    }

    async function fit(modelId) {
        const model = getModel(modelId);
        if (!model) return { level: 'ok', reasons: [], recommend: null };
        const cls = await deviceClass();
        return assessFit(model, {
            bytes: estimatedBytes(model, cls), deviceClass: cls, mobile: isMobileDevice(nav),
            deviceMemory: nav?.deviceMemory,
        });
    }

    // ── Download intent (survives navigation between pages of the site) ────

    function readIntents() { return safe(() => JSON.parse(storage?.getItem(INTENT_KEY) || '{}'), {}) || {}; }
    function writeIntent(modelId, value) {
        safe(() => {
            const intents = readIntents();
            if (value == null) delete intents[modelId]; else intents[modelId] = value;
            if (Object.keys(intents).length) storage?.setItem(INTENT_KEY, JSON.stringify(intents));
            else storage?.removeItem(INTENT_KEY);
        });
    }

    /**
     * Continue downloads the visitor started moments ago on another page of the
     * site (pressing Download, then navigating, aborts the transfer mid-flight).
     * Only an unexpired, never-cancelled, never-failed intent qualifies.
     */
    async function resumePending() {
        const intents = readIntents();
        const resumed = [];
        for (const [modelId, time] of Object.entries(intents)) {
            if (!getModel(modelId) || now() - time > INTENT_TTL_MS) { writeIntent(modelId, null); continue; }
            const current = await status(modelId);
            if (current === 'downloaded') { writeIntent(modelId, null); continue; }
            if (current === 'downloading' || readIntents()[modelId] == null) continue;
            resumed.push(modelId);
            download(modelId).catch(() => {});
        }
        return resumed;
    }

    // ── Download ────────────────────────────────────────────────────────────

    async function listing(modelId, signal) {
        const response = await doFetch(`${HF_HOST}/api/models/${modelId}/tree/main?recursive=true`, { signal, cache: 'no-store' });
        if (!response.ok) throw new Error(`Could not read the file list for ${modelId} (HTTP ${response.status})`);
        const entries = await response.json();
        const files = new Map();
        for (const entry of Array.isArray(entries) ? entries : []) {
            if (entry?.type === 'file' && typeof entry.path === 'string') files.set(entry.path, entry.lfs?.size ?? entry.size ?? 0);
        }
        return files;
    }

    async function fetchFile(file, job) {
        const response = await doFetch(file.url, { signal: job.controller.signal, cache: 'no-store' });
        if (!response.ok || !response.body) throw new Error(`${file.path}: HTTP ${response.status}`);
        return countTransfer(response, file, job);
    }

    function countTransfer(response, file, job) {
        let received = 0;
        const counted = response.body.pipeThrough(new TransformStream({
            transform(chunk, controller) {
                job.controller.signal.throwIfAborted();
                received += chunk.byteLength;
                job.loaded += chunk.byteLength;
                job.tick();
                controller.enqueue(chunk);
            },
            flush(controller) {
                job.controller.signal.throwIfAborted();
                // Reject a truncated or substituted body: the entry is never committed.
                if (file.size && received !== file.size) {
                    controller.error(new Error(`${file.path}: expected ${file.size} bytes, received ${received}`));
                }
            },
        }));
        const headers = { 'Content-Type': response.headers.get('Content-Type') || 'application/octet-stream' };
        if (file.size) headers['Content-Length'] = String(file.size);
        return new Response(counted, { status: 200, headers });
    }

    async function fetchInto(modelId, cache, file, job, runtime, source) {
        const before = job.loaded;
        let response;
        if (source) {
            const cached = await source(file.url);
            if (!cached?.body) throw new Error(`${file.path} is no longer at the source destination.`);
            response = countTransfer(cached, file, job);
        } else {
            response = await fetchFile(file, job);
        }
        try {
            if (job.folder) await writeModelFolder(job.folder, modelId, file.url, runtime, response, job.controller.signal);
            else await cache.put(file.url, response);
        } catch (error) {
            const received = job.loaded - before;
            job.loaded = before;
            if (job.controller.signal.aborted) throw job.controller.signal.reason ?? new DownloadCancelled();
            if (job.folder || error?.name === 'QuotaExceededError' || error?.name === 'UnknownError') {
                const message = job.folder ? `Could not save ${file.path} in the selected folder. Check the folder permission and available disk space.`
                    : error.name === 'QuotaExceededError' ? 'The browser rejected the write because of its storage quota.'
                        : 'Browser Cache rejected this file. The browser did not report a specific cause.';
                throw new ModelStorageError(message, {
                    stage: job.folder ? 'Folder write' : 'Cache write', file: file.path, expected: file.size, received,
                    errorName: error.name, browserMessage: error.message,
                });
            }
            throw error;
        }
        if (!job.folder) {
            sizes.set(file.url, job.loaded - before);
            job.written.push(file.url);
        }
    }

    async function downloadPlan(modelId, signal) {
        const model = getModel(modelId);
        const allowFallback = devicePreference !== 'gpu';
        const cls = await validateDevice();
        if (!model || model.unavailable) throw new Error(model?.unavailable || 'Unknown model');
        const files = await listing(modelId, signal);
        const plan = resolvePlan(model, new Set(files.keys()), cls);
        if (!plan.complete) throw new Error(`${model.name} is missing files for this device: ${plan.missing.join(', ')}`);

        const wanted = plan.files
            .map(path => ({ path, url: modelFileUrl(modelId, path), size: files.get(path) ?? 0 }))
            .sort((a, b) => a.size - b.size);   // small files first: fail fast on a broken repository
        wanted.unshift(env.runtimeFile ?? runtimeFileFor(model));
        return { cls, wanted, plan, allowFallback };
    }

    function downloadRate(bytes, started) {
        const elapsed = now() - started;
        return bytes > 0 && elapsed > 0 ? bytes * 1000 / elapsed : 0;
    }

    // Assemble verified bytes in this page, then transfer ownership to its worker.
    // This path has no cache writes, cross-tab job, or resumable download intent.
    async function downloadToMemory(modelId, controller, onProgress) {
        const { cls, wanted, plan, allowFallback } = await downloadPlan(modelId, controller.signal);
        const total = wanted.reduce((sum, file) => sum + file.size, 0);
        let lastPercent = -1;
        const started = now();
        const job = {
            controller, loaded: 0,
            tick() {
                const percent = Math.floor(job.loaded * 100 / (total || 1));
                if (percent === lastPercent) return;
                lastPercent = percent;
                onProgress(percent, job.loaded, total, downloadRate(job.loaded, started));
            },
        };
        job.tick();
        const buffers = new Map();
        for (const file of wanted) {
            controller.signal.throwIfAborted();
            buffers.set(file.url, await (await fetchFile(file, job)).arrayBuffer());
        }
        const cpu = resolvePlan(getModel(modelId), plan.files, 'wasm');
        return { ...plan, device: cls === 'wasm' ? 'wasm' : 'webgpu', buffers,
            weightsMB: Math.round((job.loaded - buffers.get(wanted[0].url).byteLength) / 1e6),
            fallback: allowFallback && cls !== 'wasm' && cpu.complete ? { device: 'wasm', dtype: cpu.dtype } : null };
    }

    async function copyPlan(modelId, job, runtime) {
        const directory = job.copySourceFolder;
        const plan = directory ? await resolveFolder(modelId, null, directory) : await resolve(modelId);
        if (!plan.complete) throw new Error('The source needs all model files for the selected Compute Device before copying.');
        const cache = directory ? null : await openCache();
        const source = directory ? async url => {
            const file = await readModelFolder(directory, modelId, url, runtime);
            return file ? new Response(file) : null;
        } : url => cache?.match(url);
        const wanted = [];
        const runtimeCopy = directory
            ? await readModelFolder(directory, modelId, runtime.url, runtime)
            : await cache?.match(runtime.url);
        if (runtimeCopy) wanted.push(runtime);
        for (const path of plan.files) {
            const url = modelFileUrl(modelId, path);
            const size = directory ? plan.folderFiles.get(path) : await entrySize(cache, url);
            if (!size) throw new Error(`${path} is not available at the source destination.`);
            wanted.push({ path, url, size });
        }
        return { cls: plan.deviceClass, wanted, source };
    }

    async function run(modelId, job) {
        const runtime = env.runtimeFile ?? runtimeFileFor(getModel(modelId));
        const { cls, wanted, source } = job.copying ? await copyPlan(modelId, job, runtime)
            : await downloadPlan(modelId, job.controller.signal);
        const cache = job.folder ? null : await openCache(true);
        if (!job.folder && !cache) throw new ModelStorageError('Browser Cache is unavailable here.', { stage: 'Open cache' });

        const pending = [];
        job.total = 0; job.loaded = 0;
        for (const file of wanted) {
            const present = job.folder
                ? (await readModelFolder(job.folder, modelId, file.url, runtime))?.size === file.size
                : !!(await cache.match(file.url));
            if (file.runtime && present) continue;   // shared runtime already stored: not part of this download
            job.total += file.size;
            if (present) job.loaded += file.size; else pending.push(file);
        }
        const remaining = job.total - job.loaded;
        if (!job.folder && remaining > 0) {
            const { free } = await storageInfo();
            if (free != null && remaining > free) {
                throw new ModelStorageError(`This download needs ${formatBytes(remaining)} more browser storage. Only ${formatBytes(free)} is available. Delete a saved model or choose a different destination.`, { stage: 'Quota preflight', remaining });
            }
        }
        job.transferStarted = now();
        job.cachedBytes = job.loaded;
        job.tick(true);
        for (const file of pending) {
            if (job.controller.signal.aborted) throw job.controller.signal.reason ?? new DownloadCancelled();
            await fetchInto(modelId, cache, file, job, runtime, source);
        }
        const saved = job.folder ? await resolveFolder(modelId, cls, job.folder) : await resolve(modelId, cls);
        if (!saved.complete) throw new ModelStorageError('Downloaded files could not be verified.', { stage: 'Verify saved files', missing: saved.missing });
    }

    async function requestPersistence() {
        // Ask once: persisted storage is exempt from automatic eviction under storage pressure.
        if (safe(() => storage?.getItem(PERSIST_KEY))) return;
        safe(() => storage?.setItem(PERSIST_KEY, '1'));
        try { if (!(await nav?.storage?.persisted?.())) await nav?.storage?.persist?.(); } catch (_) { /* best effort */ }
    }

    async function discard(urls) {
        const cache = await openCache();
        if (!cache) return;
        await Promise.all(urls.map(url => { sizes.delete(url); return cache.delete(url).catch(() => false); }));
    }

    function startJob(modelId, { directory = null, copySourceFolder = null, copying = false } = {}) {
        const destinationFailures = directory ? folderFailures : failures;
        const notify = (detail, options) => announce(
            { modelId, ...detail, ...(directory ? { localFolder: true } : {}) },
            { ...options, broadcast: !directory },
        );
        const job = {
            controller: new AbortController(), loaded: 0, total: 0, written: [], lastIntent: 0, folder: directory, copying, copySourceFolder,
            tick(force = false) {
                job.bytesPerSecond = downloadRate(job.loaded - job.cachedBytes, job.transferStarted);
                notify({ state: 'downloading', loaded: job.loaded, total: job.total, bytesPerSecond: job.bytesPerSecond, ...(copying ? { copying: true } : {}) }, { force });
                if (!directory && !job.controller.signal.aborted && !copying && now() - job.lastIntent > 5000) { job.lastIntent = now(); writeIntent(modelId, now()); }
            },
        };
        jobs.set(modelId, job);
        destinationFailures.delete(modelId);
        if (!directory && !copying) writeIntent(modelId, now());
        job.tick(true);

        job.promise = (async () => {
            try {
                await run(modelId, job);
                job.controller.signal.throwIfAborted();
                if (!directory) writeIntent(modelId, null);
                jobs.delete(modelId);
                notify({ state: 'downloaded', loaded: job.total, total: job.total });
                if (!directory) requestPersistence();
            } catch (error) {
                const reason = job.controller.signal.reason ?? error;
                const paused = reason instanceof DownloadPaused;
                const cancelled = reason instanceof DownloadCancelled;
                if (!directory && unloading && !cancelled && !paused) throw error;
                if (!directory) writeIntent(modelId, null);
                if (cancelled || paused) {
                    if (!directory && cancelled) await discard(job.written);
                    const saved = directory ? await resolveFolder(modelId, null, directory) : await resolve(modelId);
                    const message = copying ? (paused ? 'Copy paused' : 'Copy cancelled') : (paused ? 'Download paused' : 'Download cancelled');
                    destinationFailures.set(modelId, { paused, cancelled, copying });
                    jobs.delete(modelId);
                    notify({ state: saved.complete ? 'downloaded' : 'not-downloaded', message, paused, cancelled, ...(copying ? { copying: true } : {}) });
                    throw reason;
                }
                job.controller.abort();
                const message = error?.message || 'Download failed';
                const storageBlocked = error instanceof ModelStorageError;
                const diagnostics = storageBlocked ? {
                    ...error.details, ...(directory ? {} : await storageInfo()),
                    loaded: job.loaded, total: job.total,
                } : null;
                destinationFailures.set(modelId, { message, storageBlocked, diagnostics });
                jobs.delete(modelId);
                notify({ state: 'not-downloaded', message, ...(storageBlocked ? { storageBlocked, diagnostics } : {}) });
                throw error instanceof Error ? error : new Error(message);
            } finally {
                if (jobs.get(modelId) === job) jobs.delete(modelId);
            }
        })();
        return job.promise;
    }

    /**
     * Download every file this device needs for a model. Resolves once the
     * model is fully cached; rejects on failure or cancel. Safe to call twice:
     * the second call joins the download already running (in this tab or another).
     */
    function download(modelId, { localFolder = false, copyFrom = null } = {}) {
        const model = getModel(modelId);
        if (!model) return Promise.reject(new Error(`Unknown model: ${modelId}`));
        if (model.unavailable) return Promise.reject(new Error(`${model.name}: ${model.unavailable}`));
        if (folderDeletions.has(modelId)) return Promise.reject(new Error('Wait for local file deletion to finish.'));
        const copying = copyFrom === 'cache' || copyFrom === 'folder';
        if ((copyFrom === 'cache' && !localFolder) || (copyFrom === 'folder' && localFolder)) {
            return Promise.reject(new Error('Choose a different destination for the copy.'));
        }
        if ((localFolder || copyFrom === 'folder') && !folder) {
            return Promise.reject(new Error('Select a models folder first.'));
        }
        const running = jobs.get(modelId);
        if (running) {
            return !!running.folder === localFolder && running.copying === copying ? running.promise
                : Promise.reject(new Error('This model is already downloading to another destination.'));
        }
        const pending = pendingLocks.get(modelId);
        if (pending) {
            return !localFolder && pending.copying === copying ? pending.promise
                : Promise.reject(new Error('This model is already waiting to transfer to another destination.'));
        }
        if (localFolder) return startJob(modelId, { directory: folder, copying });
        const options = { copying, copySourceFolder: copyFrom === 'folder' ? folder : null };
        const locks = nav?.locks;
        if (!locks?.request) return startJob(modelId, options);

        // Reserve the transfer before the asynchronous lock callback starts.
        const reservation = { copying, reason: null };
        pendingLocks.set(modelId, reservation);
        const clear = () => {
            if (pendingLocks.get(modelId) === reservation) pendingLocks.delete(modelId);
        };
        reservation.promise = locks.request(LOCK_PREFIX + modelId, { ifAvailable: true }, async lock => {
            clear();
            if (reservation.reason) throw reservation.reason;
            if (!lock) return followRemote(modelId);
            return startJob(modelId, options);
        }).finally(clear);
        return reservation.promise;
    }

    /** Wait for the tab that owns the cache transfer, then check the saved files. */
    async function followRemote(modelId) {
        await nav.locks.request(LOCK_PREFIX + modelId, async () => {});
        if (!(await resolve(modelId)).complete) throw new Error('The transfer did not finish in the other tab.');
    }

    function stopDownload(modelId, reason, localFolder) {
        const job = jobs.get(modelId);
        if (job && !!job.folder === localFolder) {
            if (!localFolder) writeIntent(modelId, null);
            job.controller.abort(reason);
            return job.promise.catch(() => {});
        }
        if (localFolder) return;
        writeIntent(modelId, null);
        const pending = pendingLocks.get(modelId);
        if (pending) {
            pending.reason = reason;
            return pending.promise.catch(() => {});
        }
        safe(() => channel?.postMessage({ type: reason instanceof DownloadPaused ? 'pause' : 'cancel', modelId }));
    }

    function pause(modelId, { localFolder = !!jobs.get(modelId)?.folder } = {}) {
        return stopDownload(modelId, new DownloadPaused(), localFolder);
    }

    async function cancel(modelId, { localFolder = !!jobs.get(modelId)?.folder } = {}) {
        const stopped = stopDownload(modelId, new DownloadCancelled(), localFolder);
        if (stopped) await stopped;
        const records = localFolder ? folderFailures : failures;
        if (records.get(modelId)?.cancelled || (!localFolder && remote.has(modelId))) return;
        const plan = localFolder ? await resolveFolder(modelId) : await resolve(modelId);
        if (plan.complete) return;
        records.set(modelId, { cancelled: true });
        announce({
            modelId, state: 'not-downloaded', message: 'Download cancelled', cancelled: true,
            ...(localFolder ? { localFolder: true } : {}),
        }, { broadcast: !localFolder });
    }

    /** Delete a model's files (the shared runtime stays for the other models). */
    async function remove(modelId) {
        const job = jobs.get(modelId);
        if (job && !job.folder) {
            job.controller.abort(new DownloadCancelled());
            await job.promise.catch(() => {});
        }
        writeIntent(modelId, null);
        failures.delete(modelId);
        const prefix = modelUrlPrefix(modelId);
        const storageApi = cacheStorage();
        if (storageApi) {
            // Older versions of the site may have left model files in other buckets; sweep them all.
            for (const name of await storageApi.keys().catch(() => [])) {
                try {
                    const cache = await storageApi.open(name);
                    const requests = await cache.keys();
                    await Promise.all(requests.filter(request => request.url.startsWith(prefix)).map(request => cache.delete(request)));
                } catch (_) { /* unreadable bucket */ }
            }
        }
        invalidate(modelId);
        announce({ modelId, state: 'not-downloaded' });
    }

    async function removeFolder(modelId) {
        if (!folder || !getModel(modelId)) throw new Error('Select a models folder and a model first.');
        if (jobs.has(modelId) || pendingLocks.has(modelId)) throw new Error('Pause or cancel the transfer before deleting local files.');
        if (folderDeletions.has(modelId)) return;
        folderDeletions.add(modelId);
        try {
            await removeModelFolderFiles(folder, modelId);
            folderFailures.delete(modelId);
            announce({ modelId, state: 'not-downloaded', localFolder: true, removed: true }, { broadcast: false });
        } finally {
            folderDeletions.delete(modelId);
        }
    }

    /** Delete every cached model and the runtime. */
    async function removeAll() {
        for (const [modelId, job] of jobs) {
            if (job.folder) continue;
            job.controller.abort(new DownloadCancelled());
            await job.promise.catch(() => {});
            writeIntent(modelId, null);
        }
        const snapshot = await index();
        const storageApi = cacheStorage();
        if (storageApi) {
            for (const name of await storageApi.keys().catch(() => [])) {
                try {
                    if (name === MODEL_CACHE_NAME) { await storageApi.delete(name); continue; }
                    const cache = await storageApi.open(name);
                    const requests = await cache.keys();
                    await Promise.all(requests.filter(request => request.url.startsWith(`${HF_HOST}/`)).map(request => cache.delete(request)));
                } catch (_) { /* unreadable bucket */ }
            }
        }
        sizes.clear(); failures.clear();
        const affected = new Set([...snapshot.keys(), ...listModels().map(model => model.id)]);
        for (const modelId of affected) announce({ modelId, state: 'not-downloaded' });
    }

    return {
        get catalog() { return listModels(); },
        /** True on phones and tablets; steers the recommendation toward the smallest model. */
        mobile: isMobileDevice(nav),
        get: getModel,
        register: registerModel,
        formatBytes, downloadTimeRemaining,
        // Contract with the inspector panel:
        status, download, pause, cancel, remove, removeFolder, progress,
        // Settings page and manager:
        inspect, inspectAll, inspectFolder, setFolder, get folderName() { return folder?.name ?? null; }, resolve, resolveFolder, downloadToMemory, deviceClass, validateDevice, setDevicePreference, get devicePreference() { return devicePreference; }, fit, storage: storageInfo, removeAll, resumePending, announce,
        runtimeUrl: runtimeFile.url,
        cacheName: MODEL_CACHE_NAME,
    };
}
