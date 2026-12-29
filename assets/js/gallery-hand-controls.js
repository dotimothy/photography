// One camera session follows the portfolio from its landing page into embedded albums.
import { createHandPointer, handPoint } from './hand-pointer.js';
import { openHandCamera, bindCameraSettings, defaultCameraConstraints } from './hand-camera.js';
import { createCalibration, loadCalibration } from './hand-calibration.js';
import { showHandTutorial } from './hand-tutorial.js';
import { readHandModel } from './hand-model.js';

const visionURL = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.32';
const modelURL = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';
const modelMarkup = `<div class="hand-model"><strong>MediaPipe Hand Landmarker</strong>
    <span data-model-state></span><progress aria-label="Hand Tracking Model Download" hidden></progress></div>`;

function byteSize(bytes) {
    if (bytes < 1000) return bytes + ' B';
    if (bytes < 1000000) return (bytes / 1000).toFixed(1) + ' kB';
    return (bytes / 1000000).toFixed(2) + ' MB';
}

function renderModel(container, model) {
    const bar = container.querySelector('.hand-model progress');
    bar.hidden = model?.phase !== 'downloading';
    let label = 'Loads When Tracking Starts';
    if (!bar.hidden) {
        if (model.total) {
            bar.max = model.total;
            bar.value = model.received;
            label = `Downloading · ${Math.floor(100 * model.received / model.total)}% · ${byteSize(model.received)} of ${byteSize(model.total)}`;
        } else {
            bar.removeAttribute('value');
            label = 'Downloading · ' + byteSize(model.received) + ' received';
        }
    } else if (model?.phase === 'loaded') label = 'Loaded Into Memory · ' + byteSize(model.received);
    else if (model?.phase === 'failed') label = 'Download Failed · ' + model.error;
    const output = container.querySelector('[data-model-state]');
    if (output.textContent !== label) output.textContent = label;
}

const engineKey = 'portfolioHandEngine';
const gestureKey = 'portfolioHandAdvancedGestures';
const basicHint = 'Move one hand to steer the cursor. Hold it over a button until the ring fills.';
const pointerHint = 'Move your whole hand. Hold over a control for one second to select it. In Point, pinch and drag with your index finger to rotate. Choose Pan or Zoom below to change tools.';
const oneHandHint = 'Choose Zoom. Start with an open hand over a photo or scene. Slowly close your fingers together to zoom in, then open them to zoom out. A full fist takes a fitted photo to 5×. Hold still to keep that zoom. Choose Pan, then touch your thumb to your middle finger and drag. Choose Point to return.';
const zoomHint = 'For two-hand zoom, pinch with each hand and move them apart or together.';

function savedEngine() {
    try {
        const value = localStorage.getItem(engineKey);
        if (['GPU', 'CPU'].includes(value)) return value;
    } catch { /* Storage is optional. */ }
    return 'auto';
}

function gallerySettingsPane() {
    const content = document.querySelector('#settingsModal .settings-content');
    if (!content) return;
    const tabs = document.createElement('div');
    tabs.className = 'hand-settings-tabs';
    const gallery = document.createElement('div');
    const controls = document.createElement('div');
    const header = content.querySelector('.settings-header');
    while (header.nextElementSibling) gallery.append(header.nextElementSibling);
    const handSettings = document.createElement('div');
    handSettings.dataset.handSettings = '';
    controls.append(handSettings);
    const sensitivity = gallery.querySelector('#group-controls');
    if (sensitivity) controls.append(sensitivity);
    for (const [name, pane] of [['Gallery', gallery], ['Controls', controls]]) {
        const tab = document.createElement('button');
        tab.type = 'button';
        tab.textContent = name;
        if (pane === controls) tab.className = 'hand-controls-tab';
        tab.setAttribute('aria-pressed', String(pane === gallery));
        tab.onclick = () => {
            gallery.hidden = pane !== gallery;
            controls.hidden = pane !== controls;
            for (const button of tabs.children) button.setAttribute('aria-pressed', String(button === tab));
        };
        tabs.append(tab);
    }
    controls.hidden = true;
    content.append(tabs, gallery, controls);
    return handSettings;
}

function bindTrackingSettings(owner) {
    const pane = document.querySelector('[data-hand-settings]') || gallerySettingsPane();
    if (!pane) return;
    pane.innerHTML = `
        <fieldset><legend>Tracking</legend>
            <label class="setting-row"><span class="setting-label">Show Hand Tracking Button</span><input type="checkbox" data-show-hand-button></label>
            <div>
                <label class="setting-row"><span class="setting-label">Hand Tracking</span><input type="checkbox" id="hand-tracking-active" aria-describedby="hand-tracking-status"></label>
                <div class="hand-status-line"><span id="hand-tracking-status" role="status"></span></div>
            </div>
            <canvas class="hand-settings-preview" width="320" height="180" role="img" aria-label="Mirrored Webcam With Detected Hand Landmarks" hidden></canvas>
            ${modelMarkup}
            <div class="hand-speed"><strong>Tracking Performance</strong>
                <dl><div><dt>Tracking Rate</dt><dd data-hand-rate>—</dd></div>
                <div><dt>Detection Time</dt><dd data-hand-latency>—</dd></div></dl>
            </div>
            <label class="setting-row"><span class="setting-label">Tracking Engine</span>
                <select class="setting-select" id="hand-tracking-engine"><option value="auto">Auto (GPU First)</option><option>GPU</option><option>CPU</option></select></label>
            <button type="button" data-recenter>Recenter Cursor</button>
            <button type="button" data-calibrate>Calibrate Hand Controls</button>
            <p class="rendering-note" data-calibration-status></p>
        </fieldset>`;
    const visibility = pane.querySelector('[data-show-hand-button]');
    visibility.onchange = () => owner.portfolioHandControls?.setLauncherVisible(visibility.checked);
    const active = pane.querySelector('#hand-tracking-active');
    const output = pane.querySelector('#hand-tracking-status');
    const preview = pane.querySelector('.hand-settings-preview');
    const observer = new IntersectionObserver(([entry]) => {
        owner.portfolioHandControls?.setPreviewVisible(preview, entry.isIntersecting);
    });
    const syncCamera = bindCameraSettings(pane, owner);
    pane.insertAdjacentHTML('beforeend', `<fieldset class="hand-gestures"><legend>Gestures</legend>
        <button type="button" data-tutorial>One-Hand Tutorial</button>
        <label class="setting-row"><span class="setting-label">Advanced Gestures</span><input type="checkbox" data-advanced-gestures></label>
        <p class="rendering-note" data-pointing-help></p>
        <div data-advanced-help>
        <p class="rendering-note">Open your hand and sweep left for the next photo or section. Sweep right to go back.</p>
        <details><summary>Scrolling, Dragging And Zooming</summary>
            <p class="rendering-note">Point at an empty top or bottom corner to scroll. Pinch your thumb and index finger to drag, or release them for a quick click.</p>
            <p class="rendering-note">${oneHandHint}</p><p class="rendering-note">${zoomHint}</p>
        </details></div>
    </fieldset>`);
    pane.querySelector('[data-tutorial]').onclick = () => owner.portfolioHandControls?.showTutorial();
    const advanced = pane.querySelector('[data-advanced-gestures]');
    advanced.onchange = () => owner.portfolioHandControls?.setAdvancedGestures(advanced.checked);
    const engine = pane.querySelector('#hand-tracking-engine');
    const recenter = pane.querySelector('[data-recenter]');
    recenter.onclick = () => owner.portfolioHandControls?.recenter();
    const calibrate = pane.querySelector('[data-calibrate]');
    calibrate.onclick = () => owner.portfolioHandControls?.calibrate();
    const sync = () => {
        const tracker = owner.portfolioHandControls;
        visibility.disabled = !tracker;
        visibility.checked = tracker?.launcherVisible ?? true;
        active.disabled = !tracker;
        active.checked = Boolean(tracker?.active);
        advanced.checked = Boolean(tracker?.advancedGestures);
        pane.querySelector('[data-advanced-help]').hidden = !advanced.checked;
        pane.querySelector('[data-pointing-help]').textContent = advanced.checked ? pointerHint : basicHint;
        calibrate.hidden = !advanced.checked;
        pane.querySelector('[data-calibration-status]').hidden = !advanced.checked;
        const status = tracker?.status || 'Off';
        if (output.textContent !== status) output.textContent = status;
        preview.hidden = !tracker?.ready;
        renderModel(pane, tracker?.modelDownload);
        const speed = tracker?.performance;
        pane.querySelector('[data-hand-rate]').textContent = speed ? speed.fps + ' FPS' : '—';
        pane.querySelector('[data-hand-latency]').textContent = speed ? speed.ms.toFixed(1) + ' ms/frame' : '—';
        syncCamera();
        engine.value = tracker?.engine || 'auto';
        calibrate.disabled = !tracker?.ready;
        recenter.disabled = !tracker?.ready || tracker.recentering;
        calibrate.textContent = tracker?.calibrated ? 'Recalibrate Hand Controls' : 'Calibrate Hand Controls';
        pane.querySelector('[data-calibration-status]').textContent = tracker?.calibrated ? 'Personal calibration active.' :
            calibrate.disabled ? 'Turn on hand tracking to calibrate.' : 'Set your resting pointer position and pinch distance.';
    };
    engine.onchange = () => owner.portfolioHandControls?.setEngine(engine.value);
    active.addEventListener('change', () => owner.portfolioHandControls?.toggle(false));
    function subscribe() {
        owner.addEventListener('portfolio-hand-state', sync);
        observer.observe(preview);
        sync();
    }
    subscribe();
    window.addEventListener('pageshow', subscribe);
    window.addEventListener('pagehide', () => {
        observer.disconnect();
        owner.portfolioHandControls?.setPreviewVisible(preview, false);
        owner.removeEventListener('portfolio-hand-state', sync);
    });
}

function install() {
    const homeButton = document.getElementById('btn-hand-controls');
    const about = document.getElementById('about-page');
    const menus = [...document.querySelectorAll('#controls-list, #viewer-controls-list')];
    let owner = window;
    try {
        while (owner.parent !== owner && owner.parent.portfolioHandControls) owner = owner.parent;
    } catch { /* Different origin. */ }
    // The Settings modal in a standalone gallery embeds the homepage.
    if (homeButton && window.frameElement?.gallerySettings) {
        bindTrackingSettings(owner);
        return;
    }
    const mobile = window.matchMedia('(max-width: 768px), (pointer: coarse)');
    const launcherKey = () => mobile.matches ? 'portfolioShowMobileHandButton' : 'portfolioShowHandButton';
    function showHandButton() {
        let saved;
        try { saved = localStorage.getItem(launcherKey()); } catch { /* Use the layout default. */ }
        return saved ? saved === 'on' : !mobile.matches;
    }
    const buttons = menus.map(menu => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'portfolio-menu-item';
        button.textContent = 'Hand Controls';
        menu.insertBefore(button, menu.querySelector(':scope > footer, :scope > #fps-counter'));
        button.addEventListener('click', () => menu.parentElement.querySelector('button[aria-expanded="true"]')?.click());
        return button;
    });
    function showActive(active) {
        if (about) document.body.classList.toggle('about-hand-controls', active);
        for (const button of buttons) {
            button.hidden = mobile.matches && !owner.portfolioHandControls.launcherVisible && !active;
            button.setAttribute('aria-pressed', String(active));
        }
    }
    if (owner !== window) {
        const host = owner.portfolioHandControls;
        window.portfolioHandControls = host;
        bindTrackingSettings(owner);
        const sync = () => showActive(host.active);
        sync();
        for (const button of buttons) button.addEventListener('click', () => host.toggle());
        owner.addEventListener('portfolio-hand-state', sync);
        window.addEventListener('pagehide', () => owner.removeEventListener('portfolio-hand-state', sync));
        window.addEventListener('pageshow', () => {
            owner.addEventListener('portfolio-hand-state', sync);
            sync();
        });
        return;
    }
    let pendingStart = (!mobile.matches || showHandButton()) && new URLSearchParams(location.search).get('hands') === '1';
    const pointer = createHandPointer();
    let advancedGestures = false;
    try { advancedGestures = localStorage.getItem(gestureKey) === 'on'; } catch { /* Optional storage. */ }
    function setAdvancedGestures(enabled) {
        advancedGestures = enabled;
        chooseTool('Point');
        pointer.reset(false, true);
        if (session) session.cursorOrigin = null;
        try { localStorage.setItem(gestureKey, enabled ? 'on' : 'off'); } catch { /* Apply for this visit. */ }
        publish();
    }
    const showTutorial = () => showHandTutorial(advancedGestures);
    let profile = loadCalibration();
    const calibration = createCalibration(result => {
        if (result !== undefined) {
            profile = result;
            if (session) session.cursorOrigin = null;
        }
        pointer.reset();
        publish();
    });
    function calibrate() {
        if (!session?.running || session.camera?.scanning) return;
        session.recentering = null;
        pointer.reset();
        calibration.start(Boolean(profile));
    }
    function recenter() {
        if (!session?.running || session.camera.scanning || calibration.active) return;
        pointer.reset();
        session.recentering = {};
        setStatus('Hold One Hand In A Comfortable Pointing Position');
    }
    function sampleRecenter(active, hands, aspect, now) {
        const capture = active.recentering;
        const point = hands.length === 1 && handPoint(hands[0], aspect, 1, 1, profile ?? undefined);
        if (!point) {
            capture.pose = null;
            setStatus('Show One Hand To Recenter');
            return;
        }
        setStatus('Hold One Hand In A Comfortable Pointing Position');
        if (!capture.pose ||
            Math.hypot(point.wrist.x - capture.pose.wrist.x, point.wrist.y - capture.pose.wrist.y) > 0.04) {
            capture.pose = point;
            capture.since = now;
        }
        if (now - capture.since >= 1000) {
            active.cursorOrigin = pointer.recenter(point);
            active.recentering = null;
        }
    }
    let engine = savedEngine();
    function setEngine(value) {
        if (!['auto', 'GPU', 'CPU'].includes(value)) return;
        engine = value;
        try { localStorage.setItem(engineKey, value); } catch { /* Storage is optional. */ }
        publish();
    }
    function syncLauncher() {
        launcher.hidden = !showHandButton();
        publish();
    }
    mobile.addEventListener('change', syncLauncher);
    window.addEventListener('storage', event => {
        if (!event.key || event.key === launcherKey()) syncLauncher();
        if (!event.key || event.key === engineKey) {
            engine = savedEngine();
            publish();
        }
    });
    const launcher = homeButton || document.createElement('button');
    const quickRecenter = document.querySelector('.hand-recenter');
    const recenterHint = quickRecenter?.querySelector('[role="status"]');
    if (quickRecenter) quickRecenter.onclick = recenter;
    launcher.type = 'button';
    launcher.className = 'hand-launcher';
    launcher.setAttribute('aria-label', 'Hand Controls');
    launcher.setAttribute('aria-controls', 'hand-preview');
    launcher.setAttribute('aria-expanded', 'false');
    launcher.title = 'Hand Controls';
    launcher.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M8 13V6a1.5 1.5 0 0 1 3 0v5-7a1.5 1.5 0 0 1 3 0v7-6a1.5 1.5 0 0 1 3 0v7-4a1.5 1.5 0 0 1 3 0v7a7 7 0 0 1-12.6 4.2L3.8 14a1.6 1.6 0 0 1 2.4-2Z"/></svg>';
    const badge = document.createElement('span');
    badge.className = 'hand-tracking-badge';
    badge.setAttribute('aria-hidden', 'true');
    launcher.append(badge);
    const downloadNotice = document.createElement('span');
    downloadNotice.className = 'hand-download-notice';
    downloadNotice.setAttribute('aria-hidden', 'true');
    launcher.append(downloadNotice);
    if (!homeButton) document.body.append(launcher);
    launcher.hidden = !showHandButton();
    const tools = document.createElement('div');
    tools.className = 'hand-tools';
    tools.hidden = true;
    tools.setAttribute('role', 'group');
    tools.setAttribute('aria-label', 'One-Hand Controls');
    function chooseTool(name) {
        pointer.setTool(name);
        for (const button of tools.children) button.setAttribute('aria-pressed', String(button.title === name));
    }
    for (const name of ['Point', 'Pan', 'Zoom']) {
        const button = document.createElement('button');
        button.type = 'button';
        button.title = button.textContent = name;
        button.onclick = () => chooseTool(name);
        tools.append(button);
    }
    chooseTool('Point');
    document.body.append(tools);
    const panel = document.createElement('section');
    panel.id = 'hand-preview';
    panel.className = 'hand-preview';
    panel.hidden = true;
    panel.setAttribute('aria-label', 'Hand Controls');
    panel.innerHTML = '<canvas width="320" height="240" aria-label="Mirrored Webcam With Detected Hand Landmarks"></canvas><span role="status"></span><span data-hand-metrics></span><small></small><div class="hand-preview-actions"><button type="button" data-tutorial>One-Hand Tutorial</button><button type="button" data-recenter>Recenter Cursor</button><button type="button" data-calibrate>Calibrate Hand Controls</button><button type="button" data-stop>Stop Camera</button></div>';
    document.body.append(panel);
    const recenterButton = panel.querySelector('[data-recenter]');
    recenterButton.onclick = recenter;
    panel.querySelector('[role="status"]').insertAdjacentHTML('afterend', modelMarkup);
    const canvas = panel.querySelector('canvas'), ctx = canvas.getContext('2d');
    const settingsPreviews = new Set();
    const status = panel.querySelector('[role="status"]'), stopButton = panel.querySelector('[data-stop]');
    const calibrationButton = panel.querySelector('[data-calibrate]');
    calibrationButton.onclick = () => advancedGestures ? calibrate() : setAdvancedGestures(true);
    panel.querySelector('[data-tutorial]').onclick = showTutorial;
    const hint = panel.querySelector('small');
    const metrics = panel.querySelector('[data-hand-metrics]');
    function expand(open) {
        panel.hidden = !open;
        launcher.setAttribute('aria-expanded', String(open));
    }
    launcher.addEventListener('click', () => {
        expand(panel.hidden);
        if (!panel.hidden && !session && !status.textContent) start();
    });
    let session = null;
    let modelDownload = null;
    function publish() {
        showActive(Boolean(session));
        // Keep Stop Camera reachable even when tracking starts via a link.
        if (launcher.hidden && session) expand(true);
        renderModel(panel, modelDownload);
        downloadNotice.hidden = modelDownload?.phase !== 'downloading';
        if (!downloadNotice.hidden) {
            const amount = modelDownload.total ? Math.floor(100 * modelDownload.received / modelDownload.total) + '%' : byteSize(modelDownload.received);
            downloadNotice.textContent = 'Downloading Hand Model · ' + amount;
        }
        const tracking = session?.running && !session.camera?.scanning ? 'active' : session ? 'starting' : 'off';
        if (tracking !== 'active' || !advancedGestures) tools.hidden = true;
        calibrationButton.disabled = tracking !== 'active';
        recenterButton.disabled = tracking !== 'active' || Boolean(session?.recentering);
        if (quickRecenter) {
            quickRecenter.hidden = tracking !== 'active';
            quickRecenter.disabled = recenterButton.disabled;
            const message = session?.recentering ? 'Hold One Hand Still For One Second' : '';
            if (recenterHint.textContent !== message) recenterHint.textContent = message;
        }
        calibrationButton.textContent = !advancedGestures ? 'Enable Advanced Gestures' : profile ? 'Recalibrate Hand Controls' : 'Calibrate Hand Controls';
        document.body.classList.toggle('hand-pointing', tracking === 'active' && !advancedGestures);
        if (tracking === 'active') hint.textContent = advancedGestures ? pointerHint : basicHint;
        launcher.dataset.tracking = tracking;
        badge.hidden = tracking === 'off';
        badge.textContent = tracking === 'active' ? 'ON' : '…';
        const label = { active: 'Hand Tracking Active', starting: 'Hand Tracking Starting', off: 'Hand Tracking Off' }[tracking];
        launcher.setAttribute('aria-description', label);
        launcher.title = label + (status.textContent ? ' · ' + status.textContent : '');
        window.dispatchEvent(new Event('portfolio-hand-state'));
    }
    function toggle(openPanel = true) {
        if (session) stop();
        else { expand(Boolean(openPanel)); start(); }
    }
    for (const button of buttons) button.addEventListener('click', toggle);
    window.portfolioHandControls = {
        get active() { return Boolean(session); },
        get launcherVisible() { return !launcher.hidden; },
        setLauncherVisible(visible) {
            launcher.hidden = !visible;
            try { localStorage.setItem(launcherKey(), visible ? 'on' : 'off'); } catch { /* Apply for this visit. */ }
            publish();
        },
        get status() {
            const delegate = panel.dataset.delegate;
            return delegate ? `${status.textContent} · ${delegate}` : status.textContent;
        },
        get camera() { return session?.camera; },
        get ready() { return Boolean(session?.running && !session.camera?.scanning); },
        get calibrated() { return Boolean(profile); },
        calibrate, recenter,
        get recentering() { return Boolean(session?.recentering); },
        get advancedGestures() { return advancedGestures; },
        setAdvancedGestures, showTutorial,
        discoverCamera() { return session?.camera?.discover(publish); },
        setCamera(size, fps) { return session?.camera?.choose(size, fps, publish); },
        get metrics() { return session?.metrics || ''; },
        get performance() { return session?.camera?.scanning ? null : session?.performance; },
        get modelDownload() { return modelDownload; },
        setPreviewVisible(preview, visible) {
            if (visible) settingsPreviews.add(preview);
            else settingsPreviews.delete(preview);
        },
        get engine() { return engine; },
        setEngine, toggle,
    };
    publish();
    bindTrackingSettings(window);
    function setStatus(text) {
        if (status.textContent === text) return;
        status.textContent = text;
        publish();
    }

    function closeDetector(detector) {
        try { detector?.close(); }
        catch (error) { console.warn('Could not close hand detector', error); }
    }

    function stop(message = '', detail = '') {
        const current = session;
        session = null;
        chooseTool('Point');
        if (!message || modelDownload?.phase !== 'failed') modelDownload = null;
        calibration.cancel();
        pointer.reset();
        if (current) {
            clearTimeout(current.handTimeout);
            current.controller.abort();
            if (current.video.cancelVideoFrameCallback) current.video.cancelVideoFrameCallback(current.frame);
            else cancelAnimationFrame(current.frame);
            current.camera?.close();
            current.stream?.getTracks().forEach(track => track.stop());
            current.video.srcObject = null;
            closeDetector(current.detector);
        }
        delete panel.dataset.delegate;
        canvas.hidden = true;
        metrics.textContent = '';
        hint.hidden = !detail;
        hint.textContent = detail;
        status.textContent = message;
        publish();
        stopButton.textContent = message ? 'Dismiss' : 'Stop Camera';
        if (!message) expand(false);
    }

    async function start() {
        pendingStart = false;
        const video = document.createElement('video');
        video.muted = true;
        video.playsInline = true;
        const active = session = { video, controller: new AbortController() };
        modelDownload = null;
        canvas.hidden = true;
        stopButton.textContent = 'Stop Camera';
        panel.querySelector('small').hidden = true;
        setStatus('Waiting For Camera Permission…');
        try {
            if (!navigator.mediaDevices?.getUserMedia) throw Error('Camera access requires HTTPS or localhost and a supported browser.');
            const stream = await navigator.mediaDevices.getUserMedia({
                audio: false, video: { facingMode: 'user', ...defaultCameraConstraints() }
            });
            if (session !== active) { stream.getTracks().forEach(track => track.stop()); return; }
            active.stream = stream;
            stream.getVideoTracks()[0].addEventListener('ended', () => {
                if (session === active) stop('Camera Disconnected');
            });
            const camera = await openHandCamera(stream.getVideoTracks()[0]);
            if (session !== active) { camera.close(); return; }
            active.camera = camera;
            publish();
            video.srcObject = stream;
            await video.play();
            if (session !== active) return;
            setStatus('Loading Hand Tracking Runtime…');
            const { FilesetResolver, HandLandmarker } = await import(visionURL + '/vision_bundle.mjs');
            if (session !== active) return;
            const fileset = await FilesetResolver.forVisionTasks(visionURL + '/wasm');
            if (session !== active) return;
            modelDownload = { phase: 'downloading', received: 0, total: 0 };
            setStatus('Downloading Hand Tracking Model…');
            let modelBytes;
            try {
                const response = await fetch(modelURL, { signal: active.controller.signal });
                let lastReport = 0;
                modelBytes = await readHandModel(response, (received, total) => {
                    if (session !== active) return;
                    const firstChunk = received > 0 && !modelDownload.received;
                    modelDownload = { phase: 'downloading', received, total };
                    const now = performance.now();
                    if (!received || firstChunk || now - lastReport >= 100 || received === total) {
                        lastReport = now;
                        publish();
                    }
                });
            } catch (error) {
                if (session !== active) return;
                modelDownload = { phase: 'failed', error: error.message };
                stop('Hand Model Download Failed', error.message);
                return;
            }
            if (session !== active) return;
            modelDownload = { phase: 'loaded', received: modelBytes.byteLength };
            let frameCount = 0, detectionTime = 0, intervalStart = 0;
            function clearHandTimeout() {
                clearTimeout(active.handTimeout);
                active.handTimeout = null;
            }
            function watchForHand(detected, now) {
                if (detected) {
                    active.lastHandAt = now;
                    clearHandTimeout();
                }
                if (active.handTimeout != null) return;
                active.handTimeout = setTimeout(() => {
                    active.handTimeout = null;
                    if (session === active && active.running && !active.camera.scanning) stop();
                }, 3000);
            }
            function resetMeasurement() {
                clearHandTimeout();
                frameCount = 0;
                detectionTime = 0;
                intervalStart = performance.now();
                active.performance = null;
                active.metrics = '';
                metrics.textContent = '';
            }
            async function useDelegate(delegate) {
                active.running = false;
                resetMeasurement();
                setStatus(`Initializing ${delegate} Hand Tracking…`);
                const detector = await HandLandmarker.createFromOptions(fileset, {
                    baseOptions: { modelAssetBuffer: modelBytes, delegate }, runningMode: 'VIDEO', numHands: 2,
                    minHandDetectionConfidence: 0.4, minHandPresenceConfidence: 0.4, minTrackingConfidence: 0.45
                });
                if (session !== active) { closeDetector(detector); return false; }
                active.detector = detector;
                panel.dataset.delegate = delegate;
                intervalStart = performance.now();
                return true;
            }
            let configuredEngine;
            async function selectEngine() {
                pointer.reset(false, Boolean(configuredEngine));
                configuredEngine = engine;
                closeDetector(active.detector);
                active.detector = null;
                delete panel.dataset.delegate;
                if (configuredEngine !== 'auto') return useDelegate(configuredEngine);
                try { return await useDelegate('GPU'); }
                catch (error) {
                    if (session !== active) return false;
                    console.warn('GPU hand tracking could not start. Trying CPU.', error);
                    return useDelegate('CPU');
                }
            }
            if (!await selectEngine()) return;
            canvas.height = Math.round(canvas.width * video.videoHeight / video.videoWidth);
            canvas.hidden = false;
            hint.textContent = advancedGestures ? pointerHint : basicHint;
            hint.hidden = false;
            let lastFrame = -1;
            function measure(started) {
                const now = performance.now();
                detectionTime += now - started;
                frameCount++;
                if (now - intervalStart < 1000) return;
                const settings = active.camera.settings();
                const rate = Math.round(frameCount * 1000 / (now - intervalStart));
                const size = settings.width && settings.height ? ` · Webcam ${settings.width} × ${settings.height}` : '';
                const fps = settings.frameRate ? ` at ${Math.round(settings.frameRate)} FPS` : '';
                const ms = detectionTime / frameCount;
                active.performance = { fps: rate, ms };
                active.metrics = `Tracking ${rate} FPS · ${ms.toFixed(1)} ms/frame${size}${fps}`;
                metrics.textContent = active.metrics;
                frameCount = 0;
                detectionTime = 0;
                intervalStart = now;
                publish();
            }
            function schedule() {
                if (session !== active) return;
                active.frame = video.requestVideoFrameCallback
                    ? video.requestVideoFrameCallback(update) : requestAnimationFrame(update);
            }
            const update = async now => {
                if (session !== active) return;
                if (active.camera.scanning) {
                    pointer.reset(false, true);
                    resetMeasurement();
                    schedule();
                    return;
                }
                if (video.readyState >= 2 && video.currentTime !== lastFrame) {
                    lastFrame = video.currentTime;
                    try {
                        if (configuredEngine !== engine && !await selectEngine()) return;
                        let hands;
                        const started = performance.now();
                        try {
                            hands = active.detector.detectForVideo(video, now).landmarks;
                        } catch (error) {
                            if (session !== active) return;
                            if (configuredEngine !== 'auto' || panel.dataset.delegate !== 'GPU') throw error;
                            console.warn('GPU hand detection failed. Switching to CPU.', error);
                            closeDetector(active.detector);
                            active.detector = null;
                            delete panel.dataset.delegate;
                            pointer.reset();
                            if (await useDelegate('CPU')) schedule();
                            return;
                        }
                        measure(started);
                        if (!panel.hidden || settingsPreviews.size) {
                            const previewHeight = Math.round(canvas.width * video.videoHeight / video.videoWidth);
                            if (previewHeight && canvas.height !== previewHeight) canvas.height = previewHeight;
                            const { width, height } = canvas;
                            ctx.drawImage(video, 0, 0, width, height);
                            for (const [index, points] of hands.entries()) {
                                ctx.lineWidth = 2;
                                ctx.strokeStyle = index === 0 ? '#00e5ff' : '#ffb45e';
                                ctx.beginPath();
                                for (const { start, end } of HandLandmarker.HAND_CONNECTIONS) {
                                    ctx.moveTo(points[start].x * width, points[start].y * height);
                                    ctx.lineTo(points[end].x * width, points[end].y * height);
                                }
                                ctx.stroke();
                                ctx.fillStyle = 'white';
                                for (const p of points) {
                                    ctx.beginPath();
                                    ctx.arc(p.x * width, p.y * height, 2.5, 0, Math.PI * 2);
                                    ctx.fill();
                                }
                            }
                            for (const preview of settingsPreviews) {
                                if (preview.height !== height) preview.height = height;
                                preview.getContext('2d').drawImage(canvas, 0, 0);
                            }
                        }
                        active.running = true;
                        // The gallery may be inside the homepage iframe. Leave its
                        // settings accessible even on a short phone screen.
                        const album = document.querySelector('#iframe-container.active #exhibit-iframe')?.contentDocument;
                        const settings = '#settings-overlay.visible, #settingsModal.visible';
                        const hideTools = !advancedGestures || Boolean(document.querySelector(settings) || album?.querySelector(settings));
                        if (tools.hidden !== hideTools) tools.hidden = hideTools;
                        const aspect = video.videoWidth / video.videoHeight || 1;
                        hands = hands.filter(hand => handPoint(hand, aspect, 1, 1));
                        watchForHand(hands.length > 0, now);
                        if (active.recentering) sampleRecenter(active, hands, aspect, now);
                        if (calibration.active) {
                            calibration.sample(hands.length === 1 ? handPoint(hands[0], aspect, 1, 1) : null, now);
                        } else if (!active.recentering) {
                            if (hands.length && !active.cursorOrigin) {
                                active.cursorOrigin = (advancedGestures && profile?.wrist) || pointer.recenter({ wrist: hands[0][0] });
                            }
                            pointer.update(hands, aspect, profile ?? undefined, active.cursorOrigin, advancedGestures);
                        }
                        // Keep the preview stable through a few missed detections.
                        if (!active.recentering && (hands.length || active.lastHandAt == null || now - active.lastHandAt > 220)) {
                            const mode = calibration.active ? 'Calibrating' : pointer.mode();
                            setStatus(hands.length > 1 ? 'Two Hands Detected · ' + mode : hands.length ? 'Hand Detected · ' + mode : 'Show Your Hand');
                        }
                    } catch {
                        if (session === active) stop('Hand Tracking Stopped', 'Enable Hand Controls to retry.');
                        return;
                    }
                }
                schedule();
            };
            schedule();
        } catch (error) {
            if (session !== active) return;
            if (error.name === 'NotAllowedError') stop('Camera Access Declined');
            else if (error.name === 'NotFoundError') stop('No Webcam Found');
            else stop('Could Not Start Hand Controls', error.message);
        }
    }
    stopButton.addEventListener('click', () => stop());

    function suspend() {
        if (!session) return;
        pendingStart = true;
        stop();
    }
    function visibilityChanged() {
        if (document.hidden) suspend();
        else if (pendingStart && !session) start();
    }
    window.addEventListener('pagehide', suspend);
    window.addEventListener('pageshow', visibilityChanged);
    document.addEventListener('visibilitychange', visibilityChanged);
    visibilityChanged();
}

if (typeof document !== 'undefined') install();
