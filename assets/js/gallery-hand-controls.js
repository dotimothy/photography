// One camera session follows the portfolio from its landing page into embedded albums.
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

function bindTrackingSettings(owner) {
    const active = document.getElementById('hand-tracking-active');
    if (!active) return;
    const autoStart = document.getElementById('hand-tracking-autostart');
    const output = document.getElementById('hand-tracking-status');
    const sync = () => {
        const tracker = owner.portfolioHandControls;
        active.disabled = !tracker;
        active.checked = Boolean(tracker?.active);
        output.textContent = tracker?.status || 'Off';
    };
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
    // The Settings modal in a standalone gallery embeds the homepage.
    if (homeButton && window.frameElement?.gallerySettings) {
        bindTrackingSettings(window.parent);
        return;
    }
    let host;
    try { if (window.parent !== window) host = window.parent.portfolioHandControls; } catch { /* Different origin. */ }
    const buttons = homeButton ? [homeButton] : menus.map(menu => {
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
        if (homeButton) homeButton.querySelector('.menu-value').textContent = active ? 'On' : 'Off';
    }
    if (host) {
        const sync = () => showActive(host.active);
        sync();
        for (const button of buttons) button.addEventListener('click', () => host.toggle());
        window.parent.addEventListener('portfolio-hand-state', sync);
        window.addEventListener('pagehide', () => window.parent.removeEventListener('portfolio-hand-state', sync));
        window.addEventListener('pageshow', () => {
            window.parent.addEventListener('portfolio-hand-state', sync);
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
    const panel = document.createElement('section');
    panel.className = 'hand-preview';
    panel.hidden = true;
    panel.setAttribute('aria-label', 'Hand Controls');
    panel.innerHTML = '<canvas width="320" height="240" aria-label="Mirrored webcam with detected hand landmarks"></canvas><span role="status"></span><small>Swipe left or right to browse. Hold a pinch to open or close a photo.</small><button type="button">Stop Camera</button>';
    document.body.append(panel);
    const canvas = panel.querySelector('canvas'), ctx = canvas.getContext('2d');
    const status = panel.querySelector('[role="status"]'), stopButton = panel.querySelector('button');
    const hint = panel.querySelector('small');
    const photoHint = hint.textContent;
    let session = null;
    function publish() {
        showActive(Boolean(session));
        window.dispatchEvent(new Event('portfolio-hand-state'));
    }
    function toggle() {
        if (session) stop();
        else start();
    }
    for (const button of buttons) button.addEventListener('click', toggle);
    window.portfolioHandControls = {
        get active() { return Boolean(session); },
        get status() {
            const delegate = panel.dataset.delegate;
            return delegate ? `${status.textContent} · ${delegate}` : status.textContent;
        },
        toggle,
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
        if (current) {
            cancelAnimationFrame(current.frame);
            current.stream?.getTracks().forEach(track => track.stop());
            current.video.srcObject = null;
            closeDetector(current.detector);
        }
        delete panel.dataset.delegate;
        cards[selected]?.classList.remove('hand-selected');
        canvas.hidden = true;
        hint.hidden = !detail;
        hint.textContent = detail;
        status.textContent = message;
        publish();
        stopButton.textContent = message ? 'Dismiss' : 'Stop Camera';
        panel.hidden = !message;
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
        panel.hidden = false;
        canvas.hidden = true;
        stopButton.textContent = 'Stop Camera';
        panel.querySelector('small').hidden = true;
        setStatus('Waiting For Camera Permission…');
        try {
            if (!navigator.mediaDevices?.getUserMedia) throw Error('Camera access requires HTTPS or localhost and a supported browser.');
            const stream = await navigator.mediaDevices.getUserMedia({
                audio: false, video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } }
            });
            if (session !== active) { stream.getTracks().forEach(track => track.stop()); return; }
            active.stream = stream;
            stream.getVideoTracks()[0].addEventListener('ended', () => {
                if (session === active) stop('Camera Disconnected');
            });
            video.srcObject = stream;
            await video.play();
            if (session !== active) return;
            setStatus('Loading Hand Tracking…');
            const { FilesetResolver, HandLandmarker } = await import(visionURL + '/vision_bundle.mjs');
            if (session !== active) return;
            const fileset = await FilesetResolver.forVisionTasks(visionURL + '/wasm');
            if (session !== active) return;
            async function useDelegate(delegate) {
                setStatus(`Loading ${delegate} Hand Tracking…`);
                const detector = await HandLandmarker.createFromOptions(fileset, {
                    baseOptions: { modelAssetPath: modelURL, delegate }, runningMode: 'VIDEO', numHands: 1
                });
                if (session !== active) { closeDetector(detector); return false; }
                active.detector = detector;
                panel.dataset.delegate = delegate;
                return true;
            }
            try {
                if (!await useDelegate('GPU')) return;
            } catch (error) {
                if (session !== active) return;
                console.warn('GPU hand tracking could not start. Trying CPU.', error);
                if (!await useDelegate('CPU')) return;
            }
            try { sessionStorage.setItem(choiceKey, 'on'); } catch { /* Storage is optional. */ }
            canvas.height = Math.round(canvas.width * video.videoHeight / video.videoWidth);
            canvas.hidden = false;
            hint.textContent = photoHint;
            hint.hidden = false;
            const readGesture = makeGestureReader();
            let lastFrame = -1, lastDetection = -Infinity;
            const update = async now => {
                if (session !== active) return;
                if (now - lastDetection >= 70 && video.readyState >= 2 && video.currentTime !== lastFrame) {
                    lastDetection = now;
                    lastFrame = video.currentTime;
                    try {
                        let points;
                        try {
                            points = active.detector.detectForVideo(video, now).landmarks[0];
                        } catch (error) {
                            if (panel.dataset.delegate !== 'GPU') throw error;
                            console.warn('GPU hand detection failed. Switching to CPU.', error);
                            closeDetector(active.detector);
                            active.detector = null;
                            delete panel.dataset.delegate;
                            readGesture(null, now);
                            if (await useDelegate('CPU')) active.frame = requestAnimationFrame(update);
                            return;
                        }
                        const { width, height } = canvas;
                        ctx.drawImage(video, 0, 0, width, height);
                        if (points) {
                            ctx.lineWidth = 2;
                            ctx.strokeStyle = '#00e5ff';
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
                        const text = points ? 'Hand Detected' : 'Show Your Hand';
                        setStatus(text);
                        const target = surface();
                        const blockers = 'dialog[open], #settings-overlay.visible, #settingsModal.visible, #licenseOverlay:not(.hidden), .vlm-panel.vlm-open, #controls-container.expanded, #viewer-controls-container.expanded';
                        const blocked = !target || document.querySelector(blockers) || (target !== document && target.querySelector(blockers));
                        navigate(readGesture(blocked ? null : points, now), target);
                        const instruction = homeButton && target === document && cards.length
                            ? `${cards[selected].querySelector('h3').textContent} · Swipe to choose an album. Hold a pinch to open it.`
                            : photoHint;
                        if (hint.textContent !== instruction) hint.textContent = instruction;
                    } catch {
                        if (session === active) stop('Hand Tracking Stopped', 'Enable Hand Controls to retry.');
                        return;
                    }
                }
                active.frame = requestAnimationFrame(update);
            };
            active.frame = requestAnimationFrame(update);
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
