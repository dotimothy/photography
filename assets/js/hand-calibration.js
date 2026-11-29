// Coordinates are fractions of the viewport, and pinch gaps are measured in palm widths.
const storageKey = 'portfolioHandCalibration.v1';
export const defaultCalibration = { centerX: 0.5, centerY: 0.5, noiseX: 0, noiseY: 0, closed: 0.32, open: 0.52 };

export function loadCalibration() {
    try {
        const p = JSON.parse(localStorage.getItem(storageKey));
        if (p && Object.keys(defaultCalibration).every(k => Number.isFinite(p[k])) &&
            Math.abs(p.centerX - 0.5) <= 1 && Math.abs(p.centerY - 0.5) <= 1 &&
            p.noiseX >= 0 && p.noiseX <= 0.18 && p.noiseY >= 0 && p.noiseY <= 0.18 &&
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
    let samples = [], pointing, missingSince;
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
    const aim = '1 of 2 · Rest your wrist. Point comfortably toward the center with your thumb apart and hold still.';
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
            missingSince = null;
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
                missingSince ??= now;
                instruct('Show one hand to continue, or keep it out of view for six seconds to cancel.');
                if (now - missingSince >= 6000) finish();
                return;
            }
            missingSince = null;
            instruct(pointing ? pinch : aim);
            if ((!pointing && (point.gap < 0.45 || Math.abs(point.x - 0.5) > 1 || Math.abs(point.y - 0.5) > 1)) ||
                (pointing && point.gap > Math.min(pointing.gap - 0.18, pointing.gap * 0.65, 0.55))) {
                clearSamples();
                return;
            }
            const first = samples[0];
            if (first && (Math.hypot(point.x - first.x, point.y - first.y) > 0.09 || Math.abs(point.gap - first.gap) > 0.14)) clearSamples();
            samples.push({ x: point.x, y: point.y, gap: point.gap, now });
            progress.value = Math.min(1, (now - samples[0].now) / 700);
            if (progress.value < 1 || samples.length < 4) return;
            const gap = quantile(samples.map(p => p.gap));
            if (!pointing) {
                const centerX = quantile(samples.map(p => p.x)), centerY = quantile(samples.map(p => p.y));
                pointing = { centerX, centerY, gap,
                    noiseX: quantile(samples.map(p => Math.abs(p.x - centerX)), 0.8),
                    noiseY: quantile(samples.map(p => Math.abs(p.y - centerY)), 0.8) };
                clearSamples();
                instruct(pinch);
            } else {
                const range = Math.min(1.4, pointing.gap - gap);
                const { centerX, centerY, noiseX, noiseY } = pointing;
                finish({ centerX, centerY, noiseX, noiseY, closed: gap + range * 0.28, open: gap + range * 0.60 });
            }
        }
    };
}
