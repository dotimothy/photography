// Replay webcam landmarks at 30 Hz over the real homepage and its WebGL controls.
import assert from 'node:assert/strict';
import { chromium } from '../.cache/browser/node_modules/playwright/index.mjs';

const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
});
const base = process.env.SITE_URL || 'http://localhost:8001';
try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
    page.setDefaultTimeout(8000);
    page.on('pageerror', error => { throw error; });
    for (const selection of ['dwell', 'pinch', 'astronomy']) {
        await page.goto(base + '/index.html?mode=3d', { waitUntil: 'domcontentloaded' });
        await page.locator('#welcome-screen .explore-btn').first().waitFor();
        await page.evaluate(async () => {
            const pointer = (await import('./assets/js/hand-pointer.js')).createHandPointer();
            let now = performance.now();
            window.replay = (x, y, count, pose = {}) => {
                const previous = performance.now;
                const samples = [];
                try {
                    performance.now = () => now;
                    for (let i = 0; i < count; i++) {
                        now += 1000 / 30;
                        const hand = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5 }));
                        hand[5].x += 0.05;
                        hand[17].x -= 0.05;
                        const jitter = (i % 4 < 2 ? 1 : -1) * (pose.jitter || 0);
                        hand[8] = { x: hand[5].x + (0.5 - (x + jitter) / innerWidth) * 0.125,
                            y: 0.5 + ((y - jitter) / innerHeight - 0.5) * 0.092 - 0.055 };
                        hand[4] = { x: hand[8].x + (pose.pinch ? 0.01 : 0.08), y: hand[8].y };
                        hand[12] = { x: hand[4].x + (pose.pan ? 0.01 : 0.09), y: hand[4].y };
                        if (pose.tucked) {
                            hand[12] = { x: 0.51, y: 0.49 };
                            hand[4] = { ...hand[12] };
                        }
                        if (pose.curl !== undefined) {
                            const reach = 0.94 - 0.5 * pose.curl;
                            for (const base of [5, 9, 13, 17]) {
                                const start = hand[base];
                                const end = base === 5 ? hand[8] : { x: start.x, y: start.y - 0.1 };
                                [0, (1 + reach) / 4, (1 + reach) / 2, reach].forEach((f, j) => {
                                    hand[base + j] = { x: start.x + f * (end.x - start.x), y: start.y + f * (end.y - start.y) };
                                });
                            }
                        }
                        for (const p of hand) {
                            p.x += (0.5 - x / innerWidth) / 3.5;
                            p.y += (y / innerHeight - 0.5) / 3;
                        }
                        if (pose.jitter) {
                            hand[0].x += 0.002 * Math.sin(i * 1.7);
                            hand[0].y += 0.003 * Math.cos(i * 1.3);
                        }
                        if (i === pose.spike) hand[0].x += 0.08;
                        pointer.update(pose.missing ? [] : [hand], 1, undefined, { x: 0.5, y: 0.5 }, true);
                        const cursor = document.querySelector('.hand-cursor');
                        samples.push({ mode: pointer.mode(), x: parseFloat(cursor?.style.left), y: parseFloat(cursor?.style.top),
                            title: cursor?.textContent, progress: parseFloat(cursor?.style.getPropertyValue('--hand-dwell')) });
                    }
                } finally { performance.now = previous; }
                return samples;
            };
            window.tool = pointer.setTool;
            window.resetHand = () => pointer.reset();
        });
        const welcome = await page.evaluate(() => {
            const rect = document.querySelector('#welcome-screen .explore-btn').getBoundingClientRect();
            const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
            replay(x, y, 12);
            const drift = replay(x, y, 8, { jitter: 24, spike: 3 });
            const before = drift.at(-1).progress;
            replay(x, y, 9, { missing: true });
            const after = replay(x, y, 2).at(-1).progress;
            const selectedEarly = state.hasExplored;
            replay(x, y, 14);
            resetHand();
            return { selectedEarly, before, after, selected: state.hasExplored, maxDrift: Math.max(...drift.map(s => Math.hypot(s.x - x, s.y - y))) };
        });
        assert.ok(welcome.maxDrift < 16, JSON.stringify(welcome));
        assert.ok(welcome.after >= welcome.before && welcome.after < welcome.before + 0.1);
        assert.ok(!welcome.selectedEarly && welcome.selected);
        await page.locator('#welcome-screen').waitFor({ state: 'hidden' });
        await page.waitForFunction(() => !cameraTravel);
        const scene = await page.evaluate(() => {
            const x = 185, y = 260;
            tool('Pan');
            replay(x, y, 8);
            const before = controls.target.clone();
            const distance = camera.position.distanceTo(controls.target);
            replay(x, y, 8, { pan: true });
            const panning = replay(x + 45, y, 9, { pan: true });
            const duringPan = [...replay(x, y, 10, { curl: 0 }), ...replay(x, y, 24, { curl: 0.9 })];
            tool('Point');
            const pointing = [
                ...replay(x, y, 4, { curl: 0.8 }),
                ...replay(x, y, 8),
                ...replay(x, y, 8, { tucked: true }),
                ...replay(x, y, 7, { curl: 0 }),
                ...replay(x, y, 24, { curl: 0.65 }),
                ...replay(x, y, 20, { pan: true }),
                ...replay(x, y, 8),
            ];
            resetHand();
            return { moved: before.distanceTo(controls.target), pan: panning.at(-1).mode, modes: [...duringPan.slice(2), ...pointing].map(s => s.mode),
                zoomChange: camera.position.distanceTo(controls.target) - distance };
        });
        assert.ok(scene.moved > 0 && scene.pan === 'Pan', JSON.stringify(scene));
        assert.ok(scene.modes.every(mode => mode === 'Cursor'), JSON.stringify(scene));
        assert.ok(Math.abs(scene.zoomChange) < 0.001);
        await page.getByRole('button', { name: 'Open Camera', exact: true }).click();
        await page.waitForFunction(() => cameraInspection === 'screen' && !cameraTravel);
        const result = await page.evaluate(selection => {
            const canvas = document.querySelector('#mode-3d canvas');
            const initialZoom = cameraZoom;
            canvas.dispatchEvent(new CustomEvent('portfolio-hand-transform', { detail: { dx: 0, dy: 0, scale: 2 } }));
            const rows = cameraControlRects();
            const row = name => rows.find(zone => zone.label === name + ' / FULL GALLERY');
            const desired = selection === 'astronomy' ? 'ASTRONOMY' : 'FOOD';
            const target = row(desired), previous = row(desired === 'FOOD' ? 'ASTRONOMY' : 'FOOD');
            const x = target.x + target.w / 2, y = target.y + target.h / 2;
            replay(x, previous.y + previous.h / 2, 20);
            const samples = replay(x, y, 18);
            const result = { menuStable: cameraZoom === initialZoom, tooltip: samples.at(-1).title, title: canvas.title, label: canvas.getAttribute('aria-label'),
                progress: samples.at(-1).progress, premature: els.iframeOverlay.classList.contains('active') };
            if (selection === 'astronomy') {
                const excursion = replay(x, target.y + target.h + 6, 4, { jitter: 95 });
                result.steady = excursion.every(s => s.title === 'Open Astronomy Gallery');
                replay(x, y, 26, { jitter: 95, pan: true });
            } else if (selection === 'dwell') replay(x + 55, y, 20);
            else {
                replay(x, y, 5, { pinch: true });
                replay(x, y, 2);
            }
            resetHand();
            return result;
        }, selection);
        assert.ok(result.menuStable);
        assert.deepEqual([result.tooltip, result.title, result.label], Array(3).fill(selection === 'astronomy' ? 'Open Astronomy Gallery' : 'Open Food Gallery'));
        assert.ok(!result.premature && result.progress > 0 && result.progress < 0.6);
        if (selection === 'astronomy') assert.ok(result.steady);
        const gallery = selection === 'astronomy' ? 'astronomy' : 'food';
        await page.waitForFunction(name => document.querySelector('#iframe-container.active #exhibit-iframe')?.src.includes('/portfolios/' + name + '/'), gallery);
        console.log('30 FPS replay passed for pointer drift, dropout, pan, zoom rejection and ' + gallery + ' selection by ' + (selection === 'pinch' ? 'pinch' : 'dwell'));
    }
} finally {
    await browser.close();
}
