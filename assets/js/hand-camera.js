// Capability ranges describe each axis separately. Query the track for actual
// width/height pairs, using native frames when the browser exposes resizeMode.
const commonResolutions = [
    [7680, 4320], [4096, 2160], [3840, 2160], [2560, 1440], [1920, 1080],
    [1600, 1200], [1280, 960], [1280, 720], [1024, 768], [800, 600],
    [640, 480], [640, 360], [320, 240],
];
const defaultCameraMode = { width: 1920, height: 1080, frameRate: 30 };

export function defaultCameraConstraints() {
    return {
        width: { ideal: defaultCameraMode.width },
        height: { ideal: defaultCameraMode.height },
        frameRate: { ideal: defaultCameraMode.frameRate },
    };
}

function pixelCount(resolution) {
    const [width, height] = resolution.split('x').map(Number);
    return width * height;
}

export async function openHandCamera(track) {
    const caps = track.getCapabilities?.() || {};
    const native = caps.resizeMode?.includes('none') ? { resizeMode: { exact: 'none' } } : {};
    const size = track.getSettings();
    const preferenceKey = size.deviceId && 'portfolioHandCamera:' + size.deviceId;
    const maxWidth = caps.width?.max || Math.max(size.width || 0, 7680);
    const maxHeight = caps.height?.max || Math.max(size.height || 0, 4320);
    const maxRate = caps.frameRate?.max || 240;
    const sizes = new Set();
    const highestRates = new Map();
    let selected = 'auto', rate = 'auto', message = '';
    let busy = false, scanning = false, completed = false, closed = false;
    let autoSize = (size.width || defaultCameraMode.width) + 'x' + (size.height || defaultCameraMode.height);
    const remember = ({ width, height, frameRate }, maximized = false) => {
        if (!width || !height) return;
        const size = width + 'x' + height;
        sizes.add(size);
        if (maximized && frameRate > 0) highestRates.set(size, frameRate);
    };
    remember(size);
    async function apply(resolution, fps) {
        const constraints = defaultCameraConstraints();
        if (resolution !== 'auto') {
            const [w, h] = resolution.split('x').map(Number);
            constraints.width = { exact: w };
            constraints.height = { exact: h };
            if (native.resizeMode) constraints.resizeMode = { ideal: 'none' };
        }
        if (fps !== 'auto') constraints.frameRate = { exact: Number(fps) };
        await track.applyConstraints(constraints);
        const applied = track.getSettings();
        remember(applied);
        if (resolution === 'auto' && applied.width && applied.height) autoSize = applied.width + 'x' + applied.height;
    }
    if (preferenceKey) {
        try {
            const saved = JSON.parse(localStorage.getItem(preferenceKey));
            if (saved && (saved.size === 'auto' || /^\d+x\d+$/.test(saved.size)) &&
                    (saved.fps === 'auto' || Number(saved.fps) > 0)) {
                await apply(saved.size, saved.fps);
                selected = saved.size;
                rate = saved.fps;
            }
        } catch { /* The stored mode or storage itself may be unavailable. */ }
    }
    return {
        get selected() { return selected; }, get rate() { return rate; },
        get message() { return message; }, get busy() { return busy; },
        get scanning() { return scanning; }, get completed() { return completed; },
        get sizes() { return [...sizes].sort((a, b) => pixelCount(b) - pixelCount(a)); },
        get autoSize() { return autoSize; },
        highestRate(size) { return highestRates.get(size === 'auto' ? this.autoSize : size); },
        caps, settings: () => track.getSettings(),
        async choose(resolution, fps, publish) {
            if (busy || scanning || track.readyState !== 'live') return;
            busy = true;
            message = '';
            publish();
            try {
                await apply(resolution, fps);
                selected = resolution;
                rate = fps;
                if (preferenceKey) {
                    try { localStorage.setItem(preferenceKey, JSON.stringify({ size: resolution, fps })); } catch { /* Storage is optional. */ }
                }
            } catch { message = 'This camera does not support that resolution and frame rate together.'; }
            finally { busy = false; publish(); }
        },
        async discover(publish) {
            if (busy || scanning || completed || track.readyState !== 'live') return;
            scanning = true;
            publish();
            let limited = false;
            try {
                // A clone shares its physical camera with the original. Probing
                // the original allows the camera to switch native sensor modes.
                // Browsers offering native frames can negotiate each successively
                // smaller width, then each height at that width, including unusual sizes.
                if (native.resizeMode) {
                    const next = async constraints => {
                        if (closed || track.readyState !== 'live') return;
                        try { await track.applyConstraints({ ...native, ...constraints }); }
                        catch (e) { if (e.name === 'OverconstrainedError') return; throw e; }
                        return track.getSettings();
                    };
                    let w = maxWidth, consecutiveWidths = 0;
                    while (w >= (caps.width?.min || 1)) {
                        const row = await next({ width: { max: w, ideal: w } });
                        if (!row?.width || row.width > w) break;
                        consecutiveWidths = row.width === w ? consecutiveWidths + 1 : 0;
                        let h = maxHeight, consecutiveHeights = 0;
                        while (h >= (caps.height?.min || 1)) {
                            const mode = await next({ width: { exact: row.width }, height: { max: h, ideal: h } });
                            if (!mode?.height || mode.height > h || mode.width !== row.width) break;
                            remember(mode);
                            if (!highestRates.has(mode.width + 'x' + mode.height)) {
                                const fastest = await next({ width: { exact: mode.width }, height: { exact: mode.height }, frameRate: { ideal: maxRate } });
                                if (fastest) remember(fastest, true);
                            }
                            consecutiveHeights = mode.height === h ? consecutiveHeights + 1 : 0;
                            h = mode.height - 1;
                            // Some virtual sensors accept every pixel dimension.
                            if (consecutiveHeights >= 32) { limited = true; break; }
                        }
                        if (consecutiveWidths >= 32) limited = true;
                        if (limited) break;
                        w = row.width - 1;
                    }
                } else {
                    limited = true;
                    for (const [w, h] of commonResolutions) {
                        if (closed || w > maxWidth || h > maxHeight) continue;
                        try { await track.applyConstraints({ width: { exact: w }, height: { exact: h }, frameRate: { ideal: maxRate } }); remember(track.getSettings(), true); }
                        catch (e) { if (e.name !== 'OverconstrainedError') throw e; }
                    }
                }
                completed = true;
                if (limited) message = 'Verified sizes are listed. Use Custom for other dimensions.';
            } catch { completed = true; message = 'Camera mode discovery is unavailable. You can enter a custom size.'; }
            finally {
                if (!closed && track.readyState === 'live') {
                    try { await apply(selected, rate); } catch { message = 'Select a resolution to restore the webcam settings.'; }
                }
                scanning = false;
                publish();
            }
        },
        close() { closed = true; }
    };
}

export function bindCameraSettings(pane, owner) {
    const fields = document.createElement('fieldset');
    const defaultSizeLabel = `Default · ${defaultCameraMode.width} × ${defaultCameraMode.height}`;
    const defaultRateLabel = `Default · ${defaultCameraMode.frameRate} FPS`;
    fields.className = 'hand-camera-settings';
    fields.innerHTML = `<legend>Webcam</legend>
        <label class="setting-row"><span id="webcam-size-label">Resolution</span>
            <select class="setting-select" aria-labelledby="webcam-size-label" data-size><option value="auto">${defaultSizeLabel}</option></select></label>
        <div data-custom-size hidden>
            <label class="setting-row">Width (px)<input class="setting-input" type="number" min="1" step="1" required></label>
            <label class="setting-row">Height (px)<input class="setting-input" type="number" min="1" step="1" required></label></div>
        <label class="setting-row"><span id="webcam-rate-label">Frame Rate</span>
            <select class="setting-select" aria-labelledby="webcam-rate-label" data-rate><option value="auto">${defaultRateLabel}</option></select></label>
        <label class="setting-row" data-custom-rate hidden>Custom FPS
            <input class="setting-input" type="number" min="0.01" step="any" required></label>
        <div class="setting-row hand-camera-current"><span>Active Webcam</span><output>Off</output></div>
        <button type="button" data-apply>Apply Webcam Settings</button>
        <p class="rendering-note" role="status" data-camera-note></p>`;
    pane.append(fields);
    const size = fields.querySelector('[data-size]');
    const rate = fields.querySelector('[data-rate]');
    const dimensions = fields.querySelector('[data-custom-size]');
    const customRate = fields.querySelector('[data-custom-rate]');
    const [width, height] = dimensions.querySelectorAll('input');
    const fps = customRate.querySelector('input');
    const output = fields.querySelector('output');
    const button = fields.querySelector('button');
    const note = fields.querySelector('[data-camera-note]');
    let previous, optionsKey, ratesKey, appliedSize, appliedRate, shown = false;

    const formatSize = value => value.replace('x', ' × ');
    const formatRate = value => Number(value.toFixed(2)) + ' FPS';
    function sync() {
        const camera = owner.portfolioHandControls?.camera;
        fields.disabled = !camera;
        if (!camera) {
            if (previous) {
                size.replaceChildren(new Option(defaultSizeLabel, 'auto'));
                rate.replaceChildren(new Option(defaultRateLabel, 'auto'));
            }
            dimensions.hidden = customRate.hidden = true;
            previous = null;
            optionsKey = ratesKey = null;
            if (output.textContent !== 'Off') output.textContent = 'Off';
            const instruction = 'Enable hand tracking to configure the webcam.';
            if (note.textContent !== instruction) note.textContent = instruction;
            return;
        }
        const settings = camera.settings();
        const applied = camera !== previous || camera.selected !== appliedSize || camera.rate !== appliedRate;
        const sizes = camera.sizes;
        const key = [camera.autoSize, ...sizes].join();
        if (key !== optionsKey || camera !== previous) {
            const value = applied ? camera.selected : size.value;
            size.replaceChildren(new Option(defaultSizeLabel, 'auto'),
                ...sizes.map(s => new Option(formatSize(s), s)), new Option('Custom…', 'custom'));
            size.value = value;
            optionsKey = key;
        }
        if (applied) {
            size.value = camera.selected;
            width.value = settings.width || '';
            height.value = settings.height || '';
            fps.value = camera.rate === 'auto' ? settings.frameRate || '' : camera.rate;
            for (const [input, cap] of [[width, camera.caps.width], [height, camera.caps.height]]) {
                if (cap?.max) input.max = cap.max; else input.removeAttribute('max');
                input.min = cap?.min || 1;
            }
        }
        dimensions.hidden = size.value !== 'custom';
        const resolution = dimensions.hidden ? size.value : width.value + 'x' + height.value;
        const fastest = camera.highestRate(resolution);
        const ceiling = fastest || camera.caps.frameRate?.max;
        const min = camera.caps.frameRate?.min || 0.01;
        const rates = [...new Set([10, 15, 24, 25, 30, 48, 50, 60, 90, 120, 144, 240, fastest,
            Number(camera.rate), settings.frameRate].filter(n => n >= min && (!ceiling || n <= ceiling)))].sort((a, b) => a - b);
        const rateKey = [fastest, ...rates].join();
        if (rateKey !== ratesKey || applied) {
            const value = applied ? String(camera.rate) : rate.value;
            rate.replaceChildren(new Option(defaultRateLabel, 'auto'),
                ...rates.map(n => new Option(formatRate(n), String(n))), new Option('Custom…', 'custom'));
            rate.value = [...rate.options].some(option => option.value === value) ? value : 'auto';
            ratesKey = rateKey;
        }
        fps.min = min;
        if (ceiling) fps.max = ceiling; else fps.removeAttribute('max');
        customRate.hidden = rate.value !== 'custom';
        previous = camera;
        appliedSize = camera.selected;
        appliedRate = camera.rate;
        const activeMode = camera.scanning ? 'Checking Modes…' : [
            settings.width && settings.height && formatSize(settings.width + 'x' + settings.height),
            settings.frameRate && formatRate(settings.frameRate),
        ].filter(Boolean).join(' · ') || 'Unavailable';
        if (output.textContent !== activeMode) output.textContent = activeMode;
        button.disabled = camera.busy || camera.scanning;
        const message = camera.scanning ? 'Checking webcam resolutions…' : camera.message;
        if (message !== note.textContent) note.textContent = message;
        if (shown && !camera.busy && !camera.completed && !camera.scanning) owner.portfolioHandControls.discoverCamera();
    }
    size.onchange = rate.onchange = width.oninput = height.oninput = sync;
    button.onclick = () => {
        if (!customRate.hidden && !fps.reportValidity()) return;
        if (!dimensions.hidden && (!width.reportValidity() || !height.reportValidity())) return;
        owner.portfolioHandControls.setCamera(dimensions.hidden ? size.value : width.value + 'x' + height.value,
            customRate.hidden ? rate.value : fps.value);
    };
    const observer = new IntersectionObserver(([entry]) => { shown = entry.isIntersecting; sync(); });
    observer.observe(fields);
    return sync;
}
