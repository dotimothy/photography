// MediaPipe and the camera are initialized only when the visitor enables hand controls.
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

function install() {
    const menus = [...document.querySelectorAll('#controls-list, #viewer-controls-list')];
    if (!menus.length) return;
    const panel = document.createElement('section');
    panel.className = 'hand-preview';
    panel.hidden = true;
    panel.setAttribute('aria-label', 'Hand Controls');
    panel.innerHTML = '<canvas width="320" height="240" aria-label="Mirrored webcam with detected hand landmarks"></canvas><span role="status"></span><small>Swipe left or right to browse. Hold a pinch to open or close a photo.</small><button type="button">Stop Camera</button>';
    document.body.append(panel);
    const canvas = panel.querySelector('canvas'), ctx = canvas.getContext('2d');
    const status = panel.querySelector('[role="status"]'), stopButton = panel.querySelector('button');
    const buttons = menus.map(menu => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'portfolio-menu-item';
        button.setAttribute('aria-pressed', 'false');
        button.innerHTML = '<span>Hand Controls</span>';
        button.addEventListener('click', () => {
            if (session) { stop(); return; }
            menu.parentElement.querySelector('button[aria-expanded="true"]')?.click();
            start();
        });
        menu.insertBefore(button, menu.querySelector(':scope > footer, :scope > #fps-counter'));
        return button;
    });
    let session = null;

    function stop(message = '') {
        const current = session;
        session = null;
        if (current) {
            cancelAnimationFrame(current.frame);
            current.stream?.getTracks().forEach(track => track.stop());
            current.video.srcObject = null;
            current.detector?.close();
        }
        for (const button of buttons) button.setAttribute('aria-pressed', 'false');
        canvas.hidden = true;
        panel.querySelector('small').hidden = true;
        status.textContent = message;
        stopButton.textContent = message ? 'Dismiss' : 'Stop Camera';
        panel.hidden = !message;
    }

    function navigate(action) {
        const app = window.galleryApp;
        if (!app?.images?.length || !action) return;
        if (action === 'next') app.next();
        else if (action === 'previous') app.prev();
        else if (app.viewState.getState() === 'explore') app.selectImage(app.currentIndex, true);
        else app.closeFullscreen();
    }

    async function start() {
        const video = document.createElement('video');
        video.muted = true;
        video.playsInline = true;
        const active = session = { video };
        for (const button of buttons) button.setAttribute('aria-pressed', 'true');
        panel.hidden = false;
        canvas.hidden = true;
        stopButton.textContent = 'Stop Camera';
        panel.querySelector('small').hidden = true;
        status.textContent = 'Waiting for camera permission…';
        try {
            if (!navigator.mediaDevices?.getUserMedia) throw Error('Camera access requires HTTPS or localhost and a supported browser.');
            const stream = await navigator.mediaDevices.getUserMedia({
                audio: false, video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } }
            });
            if (session !== active) { stream.getTracks().forEach(track => track.stop()); return; }
            active.stream = stream;
            stream.getVideoTracks()[0].addEventListener('ended', () => {
                if (session === active) stop('Camera disconnected.');
            });
            video.srcObject = stream;
            await video.play();
            if (session !== active) return;
            status.textContent = 'Loading hand tracking…';
            const { FilesetResolver, HandLandmarker } = await import(visionURL + '/vision_bundle.mjs');
            if (session !== active) return;
            const fileset = await FilesetResolver.forVisionTasks(visionURL + '/wasm');
            if (session !== active) return;
            const detector = await HandLandmarker.createFromOptions(fileset, {
                baseOptions: { modelAssetPath: modelURL }, runningMode: 'VIDEO', numHands: 1
            });
            if (session !== active) { detector.close(); return; }
            active.detector = detector;
            canvas.height = Math.round(canvas.width * video.videoHeight / video.videoWidth);
            canvas.hidden = false;
            panel.querySelector('small').hidden = false;
            const readGesture = makeGestureReader();
            let lastFrame = -1, lastDetection = -Infinity;
            const update = now => {
                if (session !== active) return;
                if (now - lastDetection >= 70 && video.readyState >= 2 && video.currentTime !== lastFrame) {
                    lastDetection = now;
                    lastFrame = video.currentTime;
                    try {
                        const points = detector.detectForVideo(video, now).landmarks[0];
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
                        const text = points ? 'Hand detected' : 'Show your hand';
                        if (status.textContent !== text) status.textContent = text;
                        const blocked = document.querySelector('dialog[open], #settingsModal.visible, #licenseOverlay:not(.hidden), .vlm-panel.vlm-open, #controls-container.expanded, #viewer-controls-container.expanded');
                        navigate(readGesture(blocked ? null : points, now));
                    } catch { stop('Hand tracking stopped. Enable Hand Controls to retry.'); return; }
                }
                active.frame = requestAnimationFrame(update);
            };
            active.frame = requestAnimationFrame(update);
        } catch (error) {
            if (session === active) stop(error.name === 'NotAllowedError' ? 'Camera access was declined.' :
                error.name === 'NotFoundError' ? 'No webcam found.' : 'Could not start hand controls. ' + error.message);
        }
    }
    stopButton.addEventListener('click', () => stop());
    window.addEventListener('pagehide', () => stop());
    document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); });
}

if (typeof document !== 'undefined') install();
