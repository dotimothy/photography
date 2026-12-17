// Coordinates are fractions of the viewport, and pinch gaps are measured in palm widths.
const storageKey = 'portfolioHandCalibration.v1';
export const defaultCalibration = { centerX: 0.5, centerY: 0.5, noiseX: 0, noiseY: 0, closed: 0.32, open: 0.52 };

const gainX = 3.5, gainY = 3;

// Keep coordinates unclamped so a captured drag can continue past a screen edge.
export function wristPosition(wrist, origin, width, height) {
    return {
        x: (0.5 + (origin.x - wrist.x) * gainX) * width,
        y: (0.5 + (wrist.y - origin.y) * gainY) * height,
    };
}

export function loadCalibration() {
    try {
        const p = JSON.parse(localStorage.getItem(storageKey));
        if (p && Object.keys(defaultCalibration).every(k => Number.isFinite(p[k])) &&
            Math.abs(p.centerX - 0.5) <= 1 && Math.abs(p.centerY - 0.5) <= 1 &&
            p.noiseX >= 0 && p.noiseX <= 0.18 && p.noiseY >= 0 && p.noiseY <= 0.18 &&
            (!p.wrist || [p.wrist.x, p.wrist.y].every(v => Number.isFinite(v) && v >= 0 && v <= 1)) &&
            p.closed > 0 && p.open > p.closed && p.open <= 2) return p;
    } catch { /* Storage may be unavailable. */ }
    return null;
}

function quantile(values, fraction = 0.5) {
    values.sort((a, b) => a - b);
    return values[Math.floor(values.length * fraction)];
}

export function createCalibration(onFinish) {
    const dialog = document.createElement('dialog');
    dialog.className = 'hand-calibration';
    dialog.setAttribute('aria-labelledby', 'hand-calibration-title');
    dialog.innerHTML = `<h2 id="hand-calibration-title">Calibrate Hand Controls</h2>
        <p role="status"></p><progress max="1" value="0" aria-label="Steady Pose"></progress>
        <button type="button" data-cancel>Cancel</button>
        <button type="button" data-defaults hidden>Use Default Calibration</button>`;
    const message = dialog.querySelector('p'), progress = dialog.querySelector('progress');
    let samples = [], pointing;
    function clearSamples() { samples = []; progress.value = 0; }
    function finish(profile) {
        if (!dialog.open) return;
        dialog.close();
        clearSamples();
        if (profile !== undefined) {
            try {
                if (profile) localStorage.setItem(storageKey, JSON.stringify(profile));
                else localStorage.removeItem(storageKey);
            } catch { /* Apply for this session. */ }
        }
        onFinish(profile);
    }
    function instruct(text) {
        if (message.textContent !== text) message.textContent = text;
    }
    const aim = '1 of 2 · Hold your hand comfortably at the center with your thumb apart and hold still.';
    const pinch = '2 of 2 · Touch your thumb to your index fingertip and hold the pinch.';
    const defaults = dialog.querySelector('[data-defaults]');
    defaults.onclick = () => finish(null);
    dialog.querySelector('[data-cancel]').onclick = () => finish();
    dialog.oncancel = event => { event.preventDefault(); finish(); };
    return {
        start(hasProfile) {
            if (dialog.open) return;
            if (!dialog.isConnected) document.body.append(dialog);
            pointing = null;
            defaults.hidden = !hasProfile;
            clearSamples();
            instruct(aim);
            dialog.showModal();
        },
        cancel: () => finish(),
        get active() { return dialog.open; },
        sample(point, now) {
            if (!point) {
                clearSamples();
                instruct('Show one hand to continue. Tracking stops after three seconds without a hand.');
                return;
            }
            instruct(pointing ? pinch : aim);
            if ((!pointing && point.gap < 0.34) ||
                (pointing && point.gap > Math.min(pointing.gap - 0.12, pointing.gap * 0.76, 0.60))) {
                clearSamples();
                return;
            }
            const first = samples[0];
            const x = point.wrist.x, y = point.wrist.y;
            if (first && (Math.hypot(x - first.x, y - first.y) > 0.03 || Math.abs(point.gap - first.gap) > 0.14)) clearSamples();
            samples.push({ x, y, gap: point.gap, now });
            progress.value = Math.min(1, (now - samples[0].now) / 500);
            if (progress.value < 1 || samples.length < 4) return;
            const gap = quantile(samples.map(p => p.gap));
            if (!pointing) {
                const centerX = quantile(samples.map(p => p.x)), centerY = quantile(samples.map(p => p.y));
                pointing = { wrist: { x: centerX, y: centerY }, gap,
                    noiseX: gainX * quantile(samples.map(p => Math.abs(p.x - centerX)), 0.8),
                    noiseY: gainY * quantile(samples.map(p => Math.abs(p.y - centerY)), 0.8) };
                clearSamples();
                instruct(pinch);
            } else {
                const range = Math.min(1.4, pointing.gap - gap);
                const { wrist, noiseX, noiseY } = pointing;
                finish({ ...defaultCalibration, wrist, noiseX, noiseY, closed: gap + range * 0.38, open: gap + range * 0.64 });
            }
        }
    };
}
