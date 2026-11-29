// One camera session follows the portfolio from its landing page into embedded albums.
import { createHandPointer } from './hand-pointer.js';
import { openHandCamera, bindCameraSettings } from './hand-camera.js';

const visionURL = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.32';
const modelURL = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

export function makeGestureReader() {
    let samples = [], pinchSince = null, pinched = false, cooldownUntil = 0;
    return (points, now) => {
        if (!points) {
            samples = [];
            pinchSince = null;
            pinched = false;
            return;
        }
        const distance = (a, b) => Math.hypot(points[a].x - points[b].x, points[a].y - points[b].y);
        const palm = distance(5, 17);
        if (palm < 0.035) {
            samples = [];
            pinchSince = null;
            return;
        }
        const gap = distance(4, 8) / palm;
        if (gap < 0.27 || (pinched && gap < 0.43)) {
            samples = [];
            pinchSince ??= now;
            if (!pinched && now >= cooldownUntil && now - pinchSince >= 380) {
                pinched = true;
                cooldownUntil = now + 650;
                return 'toggle';
            }
            return;
        }
        pinched = false;
        pinchSince = null;
        if (now < cooldownUntil) return;
        const center = { x: (points[5].x + points[17].x) / 2, y: (points[5].y + points[17].y) / 2, now };
        samples = samples.filter(sample => now - sample.now <= 460);
        samples.push(center);
        const dx = center.x - samples[0].x;
        const dy = center.y - samples[0].y;
        if (samples.length >= 3 && Math.abs(dx) >= 0.18 && Math.abs(dx) > Math.abs(dy) * 1.8) {
            samples = [];
            cooldownUntil = now + 750;
            // The preview is mirrored, so increasing camera x is a swipe to the visitor's left.
            return dx > 0 ? 'next' : 'previous';
        }
    };
}

const autoStartKey = 'portfolioHandTrackingAutoStart';

function autoStartEnabled() {
    try { return localStorage.getItem(autoStartKey) !== 'off'; }
    catch { return true; }
}

const modeKey = 'portfolioHandGestureMode';
const engineKey = 'portfolioHandEngine';
const pointerHint = 'Point to aim. Pinch and release to click. Pinch and drag to scroll or rotate.';
const shortcutHint = 'Swipe to browse. Hold a pinch to open or close.';

const gestureModes = {
    page: { label: 'Page Controls', hint: pointerHint },
    pan: { label: 'One-Hand Pan', hint: 'Pinch and drag to pan a scene, gallery or open photo. Release to let go.' },
    zoom: { label: 'One-Hand Zoom', hint: 'Pinch and move up to zoom in, or down to zoom out. Release to let go.' },
    two: { label: 'Two-Hand Zoom & Pan', hint: 'Point and click with one hand. Show both hands, then pinch with each. Spread or bring them together to zoom. Move them together to pan.' },
    shortcuts: { label: 'Album Shortcuts', hint: shortcutHint },
};
const modeValues = Object.keys(gestureModes);

function preference(key, choices) {
    try {
        const saved = localStorage.getItem(key);
        if (choices.includes(saved)) return saved;
    } catch { /* Storage is optional. */ }
    return choices[0];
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
        <label class="setting-row"><span class="setting-label">Hand Tracking</span><input type="checkbox" id="hand-tracking-active"></label>
        <p class="rendering-note" id="hand-tracking-status" role="status"></p>
        <p class="rendering-note" data-hand-metrics></p>
        <label class="setting-row"><span class="setting-label">Tracking Engine</span>
            <select class="setting-select" id="hand-tracking-engine"><option value="auto">Auto (GPU First)</option><option>GPU</option><option>CPU</option></select></label>
        <label class="setting-row"><span class="setting-label">Gesture Mode</span>
            <select class="setting-select" id="hand-tracking-mode">${Object.entries(gestureModes).map(([value, option]) => `<option value="${value}">${option.label}</option>`).join('')}</select></label>
        <p class="rendering-note" data-gesture-hint></p>
        <label class="setting-row"><span class="setting-label">Start On Homepage Load</span><input type="checkbox" id="hand-tracking-autostart"></label>`;
    const active = pane.querySelector('#hand-tracking-active');
    const autoStart = pane.querySelector('#hand-tracking-autostart');
    const output = pane.querySelector('#hand-tracking-status');
    const syncCamera = bindCameraSettings(pane, owner);
    const mode = pane.querySelector('#hand-tracking-mode');
    const engine = pane.querySelector('#hand-tracking-engine');
    const sync = () => {
        const tracker = owner.portfolioHandControls;
        active.disabled = !tracker;
        active.checked = Boolean(tracker?.active);
        const status = tracker?.status || 'Off';
        if (output.textContent !== status) output.textContent = status;
        pane.querySelector('[data-hand-metrics]').textContent = tracker?.metrics.split(' · ')[0] || '';
        syncCamera();
        mode.value = tracker?.mode || 'page';
        engine.value = tracker?.engine || 'auto';
        pane.querySelector('[data-gesture-hint]').textContent = gestureModes[mode.value].hint;
    };
    mode.onchange = () => owner.portfolioHandControls?.configure(modeKey, mode.value);
    engine.onchange = () => owner.portfolioHandControls?.configure(engineKey, engine.value);
    active.addEventListener('change', () => owner.portfolioHandControls?.toggle());
    autoStart.checked = autoStartEnabled();
    autoStart.addEventListener('change', () => {
        try { localStorage.setItem(autoStartKey, autoStart.checked ? 'on' : 'off'); } catch { /* Storage is optional. */ }
    });
    window.addEventListener('storage', event => {
        if (event.key === autoStartKey || event.key === null) autoStart.checked = autoStartEnabled();
    });
    function subscribe() {
        owner.addEventListener('portfolio-hand-state', sync);
        sync();
    }
    subscribe();
    window.addEventListener('pageshow', subscribe);
    window.addEventListener('pagehide', () => owner.removeEventListener('portfolio-hand-state', sync));
}

function install() {
    const homeButton = document.getElementById('btn-hand-controls');
    const menus = [...document.querySelectorAll('#controls-list, #viewer-controls-list')];
    if (!homeButton && !menus.length) return;
    let owner = window;
    try {
        while (owner.parent !== owner && owner.parent.portfolioHandControls) owner = owner.parent;
    } catch { /* Different origin. */ }
    // The Settings modal in a standalone gallery embeds the homepage.
    if (homeButton && window.frameElement?.gallerySettings) {
        bindTrackingSettings(owner);
        return;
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
        for (const button of buttons) button.setAttribute('aria-pressed', String(active));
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
    const choiceKey = 'portfolioHandControls';
    // The homepage starts fresh on each visit. Standalone albums inherit an active session.
    let pendingStart = Boolean(homeButton) && autoStartEnabled() && !new URLSearchParams(location.search).has('settings');
    if (!homeButton) {
        try { pendingStart = sessionStorage.getItem(choiceKey) === 'on'; } catch { /* Storage is optional. */ }
    }
    const cards = [...document.querySelectorAll('#collections .nav-card[data-gallery]')];
    let selected = 0;
    const exhibit = document.getElementById('exhibit-iframe');
    const pointer = createHandPointer();
    let mode = preference(modeKey, modeValues);
    let engine = preference(engineKey, ['auto', 'GPU', 'CPU']);
    function configure(key, value) {
        if (key === modeKey && modeValues.includes(value)) {
            mode = value;
            pointer.reset();
            cards[selected]?.classList.remove('hand-selected');
        } else if (key === engineKey && ['auto', 'GPU', 'CPU'].includes(value)) {
            engine = value;
        } else return;
        try { localStorage.setItem(key, value); } catch { /* Storage is optional. */ }
        publish();
    }
    window.addEventListener('storage', event => {
        if (!event.key || event.key === modeKey) {
            mode = preference(modeKey, modeValues);
            pointer.reset();
            cards[selected]?.classList.remove('hand-selected');
        }
        if (!event.key || event.key === engineKey) engine = preference(engineKey, ['auto', 'GPU', 'CPU']);
        publish();
    });
    const launcher = homeButton || document.createElement('button');
    launcher.type = 'button';
    launcher.className = 'hand-launcher';
    launcher.setAttribute('aria-label', 'Hand Controls');
    launcher.setAttribute('aria-controls', 'hand-preview');
    launcher.setAttribute('aria-expanded', 'false');
    launcher.title = 'Hand Controls';
    launcher.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M8 13V6a1.5 1.5 0 0 1 3 0v5-7a1.5 1.5 0 0 1 3 0v7-6a1.5 1.5 0 0 1 3 0v7-4a1.5 1.5 0 0 1 3 0v7a7 7 0 0 1-12.6 4.2L3.8 14a1.6 1.6 0 0 1 2.4-2Z"/></svg>';
    if (!homeButton) document.body.append(launcher);
    launcher.hidden = false;
    const panel = document.createElement('section');
    panel.id = 'hand-preview';
    panel.className = 'hand-preview';
    panel.hidden = true;
    panel.setAttribute('aria-label', 'Hand Controls');
    panel.innerHTML = '<canvas width="320" height="240" aria-label="Mirrored webcam with detected hand landmarks"></canvas><span role="status"></span><span data-hand-metrics></span><small></small><button type="button">Stop Camera</button>';
    document.body.append(panel);
    const canvas = panel.querySelector('canvas'), ctx = canvas.getContext('2d');
    const status = panel.querySelector('[role="status"]'), stopButton = panel.querySelector('button');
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
    function publish() {
        showActive(Boolean(session));
        launcher.classList.toggle('tracking', Boolean(session));
        launcher.title = status.textContent ? 'Hand Controls · ' + status.textContent : 'Hand Controls';
        window.dispatchEvent(new Event('portfolio-hand-state'));
    }
    function toggle() {
        if (session) stop();
        else { expand(true); start(); }
    }
    for (const button of buttons) button.addEventListener('click', toggle);
    window.portfolioHandControls = {
        get active() { return Boolean(session); },
        get status() {
            const delegate = panel.dataset.delegate;
            return delegate ? `${status.textContent} · ${delegate}` : status.textContent;
        },
        get camera() { return session?.camera; },
        discoverCamera() { return session?.camera?.discover(publish); },
        setCamera(size, fps) { return session?.camera?.choose(size, fps, publish); },
        get metrics() { return session?.metrics || ''; },
        get mode() { return mode; },
        get engine() { return engine; },
        configure, toggle,
    };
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
        pointer.reset();
        if (current) {
            if (current.video.cancelVideoFrameCallback) current.video.cancelVideoFrameCallback(current.frame);
            else cancelAnimationFrame(current.frame);
            current.camera?.close();
            current.stream?.getTracks().forEach(track => track.stop());
            current.video.srcObject = null;
            closeDetector(current.detector);
        }
        delete panel.dataset.delegate;
        cards[selected]?.classList.remove('hand-selected');
        canvas.hidden = true;
        metrics.textContent = '';
        hint.hidden = !detail;
        hint.textContent = detail;
        status.textContent = message;
        publish();
        stopButton.textContent = message ? 'Dismiss' : 'Stop Camera';
        if (!message) expand(false);
    }

    function surface() {
        if (!exhibit?.parentElement.classList.contains('active')) return document;
        try { return exhibit.contentDocument; } catch { return null; }
    }

    function navigate(action, target) {
        if (!action || !target) return;
        if (homeButton && target === document) {
            if (!cards.length) return;
            if (action === 'toggle') {
                document.getElementById('btn-skip-intro')?.click();
                if (!document.getElementById('welcome-screen').classList.contains('hidden')) window.startExperience();
                // Keep the camera and its permission in this document on phones as well.
                window.handleNav(cards[selected].getAttribute('href'), true, true);
            } else {
                cards[selected].classList.remove('hand-selected');
                selected = (selected + (action === 'next' ? 1 : -1) + cards.length) % cards.length;
                const card = cards[selected];
                card.classList.add('hand-selected');
                if (card.getClientRects().length) card.scrollIntoView({ block: 'nearest', inline: 'nearest' });
            }
            return;
        }
        const app = target.defaultView?.galleryApp;
        if (!app?.images?.length) return;
        if (action === 'next') app.next();
        else if (action === 'previous') app.prev();
        else if (app.viewState.getState() === 'explore') app.selectImage(app.currentIndex, true);
        else app.closeFullscreen();
    }

    async function start() {
        pendingStart = false;
        const video = document.createElement('video');
        video.muted = true;
        video.playsInline = true;
        const active = session = { video };
        canvas.hidden = true;
        stopButton.textContent = 'Stop Camera';
        panel.querySelector('small').hidden = true;
        setStatus('Waiting For Camera Permission…');
        try {
            if (!navigator.mediaDevices?.getUserMedia) throw Error('Camera access requires HTTPS or localhost and a supported browser.');
            const stream = await navigator.mediaDevices.getUserMedia({
                audio: false, video: { facingMode: 'user', width: { ideal: 7680 }, height: { ideal: 4320 }, frameRate: { ideal: 60 } }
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
            setStatus('Loading Hand Tracking…');
            const { FilesetResolver, HandLandmarker } = await import(visionURL + '/vision_bundle.mjs');
            if (session !== active) return;
            const fileset = await FilesetResolver.forVisionTasks(visionURL + '/wasm');
            if (session !== active) return;
            let configuredHands = mode === 'two' ? 2 : 1;
            async function useDelegate(delegate) {
                setStatus(`Loading ${delegate} Hand Tracking…`);
                const detector = await HandLandmarker.createFromOptions(fileset, {
                    baseOptions: { modelAssetPath: modelURL, delegate }, runningMode: 'VIDEO', numHands: configuredHands
                });
                if (session !== active) { closeDetector(detector); return false; }
                active.detector = detector;
                panel.dataset.delegate = delegate;
                return true;
            }
            let configuredEngine;
            async function selectEngine() {
                configuredEngine = engine;
                pointer.reset();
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
            try { sessionStorage.setItem(choiceKey, 'on'); } catch { /* Storage is optional. */ }
            canvas.height = Math.round(canvas.width * video.videoHeight / video.videoWidth);
            canvas.hidden = false;
            hint.textContent = gestureModes[mode].hint;
            hint.hidden = false;
            const readGesture = makeGestureReader();
            let lastFrame = -1, frameCount = 0, intervalStart = performance.now();
            function measure(now) {
                frameCount++;
                if (now - intervalStart < 1000) return;
                const settings = active.camera.settings();
                const rate = Math.round(frameCount * 1000 / (now - intervalStart));
                const size = settings.width && settings.height ? ` · Webcam ${settings.width} × ${settings.height}` : '';
                const fps = settings.frameRate ? ` at ${Math.round(settings.frameRate)} FPS` : '';
                active.metrics = `Tracking ${rate} FPS${size}${fps}`;
                metrics.textContent = active.metrics;
                frameCount = 0;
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
                    pointer.reset();
                    readGesture(null, now);
                    frameCount = 0;
                    intervalStart = now;
                    schedule();
                    return;
                }
                if (video.readyState >= 2 && video.currentTime !== lastFrame) {
                    lastFrame = video.currentTime;
                    try {
                        if (configuredEngine !== engine && !await selectEngine()) return;
                        let hands;
                        try {
                            const requestedHands = mode === 'two' ? 2 : 1;
                            if (requestedHands !== configuredHands) {
                                configuredHands = requestedHands;
                                await active.detector.setOptions({ numHands: configuredHands });
                                if (session !== active) return;
                            }
                            hands = active.detector.detectForVideo(video, now).landmarks;
                        } catch (error) {
                            if (session !== active) return;
                            if (configuredEngine !== 'auto' || panel.dataset.delegate !== 'GPU') throw error;
                            console.warn('GPU hand detection failed. Switching to CPU.', error);
                            closeDetector(active.detector);
                            active.detector = null;
                            delete panel.dataset.delegate;
                            readGesture(null, now);
                            pointer.reset();
                            if (await useDelegate('CPU')) schedule();
                            return;
                        }
                        measure(now);
                        if (!panel.hidden) {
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
                        }
                        const points = hands[0];
                        const text = hands.length > 1 ? 'Two Hands Detected' : points ? 'Hand Detected' : 'Show Your Hand';
                        setStatus(text);
                        if (mode !== 'shortcuts') {
                            readGesture(null, now);
                            pointer.update(hands, mode);
                            if (hint.textContent !== gestureModes[mode].hint) hint.textContent = gestureModes[mode].hint;
                            schedule();
                            return;
                        }
                        const target = surface();
                        const blockers = 'dialog[open], #settings-overlay.visible, #settingsModal.visible, #licenseOverlay:not(.hidden), .vlm-panel.vlm-open, #controls-container.expanded, #viewer-controls-container.expanded';
                        const blocked = !target || document.querySelector(blockers) || (target !== document && target.querySelector(blockers));
                        navigate(readGesture(blocked ? null : points, now), target);
                        const instruction = homeButton && target === document && cards.length
                            ? `${cards[selected].querySelector('h3').textContent} · Swipe to choose an album. Hold a pinch to open it.`
                            : shortcutHint;
                        if (hint.textContent !== instruction) hint.textContent = instruction;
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
