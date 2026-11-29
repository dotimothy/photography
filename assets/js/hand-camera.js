// Capability ranges describe each axis separately. Query the track for actual
// width/height pairs, using native frames when the browser exposes resizeMode.
const commonResolutions = [
    [7680, 4320], [4096, 2160], [3840, 2160], [2560, 1440], [1920, 1080],
    [1600, 1200], [1280, 960], [1280, 720], [1024, 768], [800, 600],
    [640, 480], [640, 360], [320, 240],
];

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
    let selected = 'auto', rate = 'auto', message = '';
    let busy = false, scanning = false, completed = false, closed = false;
    let automatic;
    const remember = ({ width, height }) => {
        if (width && height) sizes.add(width + 'x' + height);
    };
    remember(size);
    async function apply(resolution, fps) {
        const [w, h] = resolution === 'auto' ? automatic : resolution.split('x').map(Number);
        const constraints = {
            width: { exact: w },
            height: { exact: h },
            frameRate: fps === 'auto' ? { ideal: maxRate } : { exact: Number(fps) },
        };
        if (native.resizeMode) constraints.resizeMode = resolution === 'auto' ? native.resizeMode : { ideal: 'none' };
        await track.applyConstraints(constraints);
        remember(track.getSettings());
    }
    if (track.applyConstraints) {
        try { await track.applyConstraints({ ...native, width: { ideal: maxWidth }, height: { ideal: maxHeight } }); }
        catch { /* Keep the usable mode initially negotiated by getUserMedia. */ }
    }
    const best = track.getSettings();
    automatic = [best.width, best.height];
    remember(best);
    if (track.applyConstraints && best.width && best.height) {
        try { await apply('auto', 'auto'); } catch { /* The camera's negotiated rate remains usable. */ }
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
                        try { await track.applyConstraints({ width: { exact: w }, height: { exact: h } }); remember(track.getSettings() || {}); }
                        catch (e) { if (e.name !== 'OverconstrainedError') throw e; }
                    }
                }
                const largest = this.sizes[0];
                if (largest) automatic = largest.split('x').map(Number);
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
    fields.className = 'hand-camera-settings';
    fields.innerHTML = `<legend>Webcam</legend>
        <label class="setting-row"><span id="webcam-size-label">Resolution</span> <select class="setting-select" aria-labelledby="webcam-size-label" data-size><option value="auto">Highest Available</option></select></label>
        <div data-custom hidden><label>Width <input type="number" min="1" step="1" required></label>
            <label>Height <input type="number" min="1" step="1" required></label></div>
        <label class="setting-row">Frame Rate <input data-fps type="number" min="0.01" step="any" placeholder="Highest Available"></label>
        <button type="button" data-apply>Apply Webcam Settings</button>
        <p class="rendering-note" data-camera-note></p>`;
    pane.append(fields);
    const size = fields.querySelector('[data-size]');
    const custom = fields.querySelector('[data-custom]');
    const [width, height] = custom.querySelectorAll('input');
    const fps = fields.querySelector('[data-fps]');
    const button = fields.querySelector('button');
    let previous, optionsKey, appliedSize, appliedRate, shown = false;
    function sync() {
        const camera = owner.portfolioHandControls?.camera;
        fields.disabled = !camera;
        const note = fields.querySelector('[data-camera-note]');
        if (!camera) {
            previous = null;
            optionsKey = null;
            note.textContent = 'Enable hand tracking to configure the webcam.';
            return;
        }
        const sizes = camera.sizes;
        const key = sizes.join();
        if (camera !== previous || key !== optionsKey) {
            const value = camera === previous ? size.value : camera.selected;
            size.replaceChildren(new Option('Highest Available', 'auto'), ...sizes.map(s => new Option(s.replace('x', ' × '), s)), new Option('Custom', 'custom'));
            size.value = value;
            optionsKey = key;
        }
        if (camera !== previous || camera.selected !== appliedSize || camera.rate !== appliedRate) {
            size.value = camera.selected;
            appliedSize = camera.selected;
            appliedRate = camera.rate;
            const settings = camera.settings();
            width.value = settings.width || '';
            height.value = settings.height || '';
            fps.value = camera.rate === 'auto' ? '' : camera.rate;
            for (const [input, cap] of [[width, camera.caps.width], [height, camera.caps.height], [fps, camera.caps.frameRate]]) {
                if (cap?.max) input.max = cap.max; else input.removeAttribute('max');
                input.min = cap?.min || (input === fps ? 0.01 : 1);
            }
            previous = camera;
        }
        custom.hidden = size.value !== 'custom';
        button.disabled = camera.busy || camera.scanning;
        note.textContent = camera.scanning ? 'Checking webcam resolutions…' : camera.message;
        if (shown && !camera.busy && !camera.completed && !camera.scanning) owner.portfolioHandControls.discoverCamera();
    }
    size.onchange = () => { custom.hidden = size.value !== 'custom'; };
    button.onclick = () => {
        if (!fps.reportValidity() || (!custom.hidden && (!width.reportValidity() || !height.reportValidity()))) return;
        owner.portfolioHandControls.setCamera(custom.hidden ? size.value : width.value + 'x' + height.value, fps.value || 'auto');
    };
    const observer = new IntersectionObserver(([entry]) => { shown = entry.isIntersecting; sync(); });
    observer.observe(fields);
    return sync;
}
