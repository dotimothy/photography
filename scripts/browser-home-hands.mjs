// Exercise the landing page and the gallery iframe with one simulated webcam.
import assert from 'node:assert/strict';
import { chromium } from '../.cache/browser/node_modules/playwright/index.mjs';

const base = process.env.SITE_URL || 'http://127.0.0.1:8765/build';
const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
});
try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
    await page.addInitScript(() => {
        const acquire = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
        window.testStreams = [];
        window.testDelegates = [];
        navigator.mediaDevices.getUserMedia = async constraints => {
            const stream = await acquire(constraints);
            window.testStreams.push(stream);
            return stream;
        };
    });
    // Feed reproducible landmarks through the ordinary video detection loop.
    await page.route('**/vision_bundle.mjs', route => route.fulfill({
        contentType: 'application/javascript',
        headers: { 'Access-Control-Allow-Origin': '*' },
        body: `
            export const FilesetResolver = { forVisionTasks() {} };
            export const HandLandmarker = {
                HAND_CONNECTIONS: [],
                createFromOptions(fileset, { numHands, baseOptions: { delegate } }) {
                    window.testHandLimit = numHands;
                    window.testDelegates.push(delegate);
                    if (delegate === 'GPU' && window.failGPUInit) throw Error('GPU unavailable');
                    return { close() {}, setOptions(options) { window.testHandLimit = options.numHands; }, detectForVideo() {
                        if (delegate === 'GPU' && window.failGPUFrame) throw Error('GPU context lost');
                        const input = window.testHand;
                        const hands = !input ? [] : Array.isArray(input) ? input : [input];
                        const landmarks = hands.slice(0, window.testHandLimit).map(hand => {
                            if (hand.swipe) hand.x = Math.min(0.85, hand.x + 0.085);
                            const points = Array.from({ length: 21 }, () => ({ x: hand.x, y: 0.5 }));
                            points[5].x += 0.05; points[17].x -= 0.05;
                            points[8].x += hand.pinch ? 0.01 : 0.08;
                            if (hand.tip) {
                                points[8] = hand.tip;
                                points[4] = { x: hand.tip.x + (hand.pinch ? 0.01 : 0.08), y: hand.tip.y };
                            }
                            return points;
                        });
                        return { landmarks };
                    }};
                }
            };`,
    }));
    await page.goto(base + '/index.html?mode=3d', { waitUntil: 'domcontentloaded' });
    const launcher = page.locator('#btn-hand-controls');
    await page.waitForFunction(() => window.portfolioHandControls?.metrics.includes(' FPS'));
    assert.equal(await launcher.getAttribute('aria-expanded'), 'false');
    const box = await launcher.boundingBox();
    assert.ok(box.x < 25 && box.y + box.height > 770);
    async function point(x, y, pinch) {
        await page.evaluate(({x,y,pinch}) => {
            window.testHand = { x: 0.5, tip: { x: 0.9 - x * 0.8 / innerWidth, y: 0.1 + y * 0.8 / innerHeight }, pinch };
        }, {x,y,pinch});
        await page.waitForFunction(({ x, y, pinch }) => {
            const cursor = document.querySelector('.hand-cursor');
            return cursor?.classList.contains('pinched') === pinch &&
                Math.hypot(parseFloat(cursor.style.left) - x, parseFloat(cursor.style.top) - y) < 3;
        }, { x, y, pinch });
    }
    const lx = box.x + box.width / 2, ly = box.y + box.height / 2;
    await point(lx, ly, false);
    await point(lx, ly, true);
    await point(lx, ly, false);
    await page.waitForFunction(() => document.getElementById('btn-hand-controls').getAttribute('aria-expanded') === 'true');
    await page.evaluate(() => { window.testHand = null; });
    await page.locator('.hand-preview canvas').waitFor({ state: 'visible' });
    assert.equal(await page.evaluate(() => testStreams.length), 1);
    assert.deepEqual(await page.evaluate(() => testDelegates), ['GPU']);
    await page.locator('#btn-controls-toggle').click();
    await page.locator('#btn-open-settings').click();
    await page.getByRole('button', { name: 'Controls', exact: true }).click();
    const engine = page.getByLabel('Tracking Engine');
    await engine.selectOption('CPU');
    await page.waitForFunction(() => document.querySelector('.hand-preview').dataset.delegate === 'CPU');
    await engine.selectOption('GPU');
    await page.waitForFunction(() => document.querySelector('.hand-preview').dataset.delegate === 'GPU');
    await engine.selectOption('auto');
    await page.waitForFunction(() => testDelegates.length >= 4);
    assert.equal(await page.evaluate(() => testStreams.length), 1);
    await page.getByLabel('Resolution', {exact:true}).scrollIntoViewIfNeeded();
    await page.waitForFunction(() => window.portfolioHandControls.camera.completed);
    await page.getByLabel('Resolution', {exact:true}).selectOption('640x480');
    const frameRate = page.getByRole('combobox', { name: 'Frame Rate', exact: true });
    assert.match(await frameRate.locator('option[value="auto"]').textContent(), /[0-9]+ FPS/);
    await frameRate.selectOption('10');
    await page.getByRole('button', {name:'Apply Webcam Settings'}).click();
    await page.waitForFunction(() => window.portfolioHandControls.metrics.includes('640 × 480 at 10 FPS'));
    await page.getByLabel('Resolution', {exact:true}).selectOption('auto');
    assert.match(await page.locator('.hand-camera-current output').textContent(), /640 × 480 · 10 FPS/);
    await frameRate.selectOption('custom');
    await page.getByLabel('Custom FPS').fill('12.5');
    await page.getByRole('button', {name:'Apply Webcam Settings'}).click();
    await page.waitForFunction(() => window.portfolioHandControls.camera.rate === '12.5');
    assert.match(await page.locator('.hand-camera-current output').textContent(), /12.5 FPS/);
    await frameRate.selectOption('auto');
    await page.getByRole('button', {name:'Apply Webcam Settings'}).click();
    await page.getByLabel('Gesture Mode').selectOption('shortcuts');
    await page.locator('#btn-close-settings').click();
    await page.evaluate(() => { window.failGPUFrame = true; });
    await page.waitForFunction(() => document.querySelector('.hand-preview').dataset.delegate === 'CPU');
    assert.deepEqual(await page.evaluate(() => testDelegates), ['GPU', 'CPU', 'GPU', 'GPU', 'CPU']);
    await page.evaluate(() => { window.testHand = { x: 0.2, swipe: true }; });
    await page.waitForFunction(() => document.querySelector('.hand-selected')?.dataset.gallery === 'food');
    await page.evaluate(() => { window.testHand = { x: 0.5, pinch: true }; });
    await page.waitForFunction(() => document.querySelector('#iframe-container.active #exhibit-iframe')?.contentWindow?.galleryApp?.images?.length);
    await page.evaluate(() => { window.testHand = null; });
    const album = page.frameLocator('#exhibit-iframe');
    const controls = album.getByRole('button', { name: 'Hand Controls', exact: true, includeHidden: true }).first();
    assert.equal(await controls.getAttribute('aria-pressed'), 'true');
    assert.equal(await album.locator('.hand-preview').count(), 0);
    await page.waitForTimeout(900);
    const before = await page.evaluate(() => document.querySelector('#exhibit-iframe').contentWindow.galleryApp.currentIndex);
    await page.evaluate(() => { window.testHand = { x: 0.2, swipe: true }; });
    await page.waitForFunction(i => document.querySelector('#exhibit-iframe').contentWindow.galleryApp.currentIndex !== i, before);
    await page.getByRole('button', { name: 'Stop Camera', exact: true }).click();
    assert.equal(await page.evaluate(() => testStreams[0].getVideoTracks()[0].readyState), 'ended');
    // Older builds saved Stop Camera for the entire tab. A fresh home page should try again.
    await page.evaluate(() => sessionStorage.setItem('portfolioHandControls', 'off'));
    for (let i = 0; i < 2; i++) {
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => document.querySelector('.hand-preview')?.dataset.delegate === 'GPU');
        assert.equal(await page.evaluate(() => testStreams.length), 1);
    }
    await page.evaluate(() => {
        Object.defineProperty(document, 'hidden', { configurable: true, value: true });
        document.dispatchEvent(new Event('visibilitychange'));
    });
    assert.equal(await page.evaluate(() => testStreams[0].getVideoTracks()[0].readyState), 'ended');
    await page.evaluate(() => {
        window.failGPUInit = true;
        delete document.hidden;
        document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.waitForFunction(() => document.querySelector('.hand-preview').dataset.delegate === 'CPU');
    assert.deepEqual(await page.evaluate(() => testDelegates), ['GPU', 'GPU', 'CPU']);
    assert.equal(await page.evaluate(() => testStreams.length), 2);
    await launcher.click();
    await page.getByRole('button', { name: 'Stop Camera', exact: true }).click();
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    assert.equal(await page.evaluate(() => window.portfolioHandControls.active), false);
    await page.locator('#btn-controls-toggle').click();
    await page.locator('#btn-open-settings').click();
    await page.getByRole('button', { name: 'Controls', exact: true }).click();
    const tracking = page.getByRole('checkbox', { name: 'Hand Tracking', exact: true });
    const autoStart = page.getByRole('checkbox', { name: 'Start On Homepage Load' });
    assert.equal(await tracking.isChecked(), false);
    await tracking.check();
    await page.waitForFunction(() => document.getElementById('hand-tracking-status').textContent === 'Show Your Hand · CPU');
    await tracking.uncheck();
    assert.equal(await page.evaluate(() => testStreams.at(-1).getVideoTracks()[0].readyState), 'ended');
    assert.equal(await page.locator('#hand-tracking-status').textContent(), 'Off');
    await autoStart.uncheck();
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !!window.portfolioHandControls);
    assert.equal(await page.evaluate(() => testStreams.length), 0);
    await page.locator('#btn-controls-toggle').click();
    await page.locator('#btn-open-settings').click();
    await page.getByRole('button', { name: 'Controls', exact: true }).click();
    assert.equal(await autoStart.isChecked(), false);
    await page.getByLabel('Gesture Mode').selectOption('page');
    await autoStart.check();
    await page.setViewportSize({ width: 390, height: 640 });
    await page.goto(base + '/index.html?mode=2d', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.portfolioHandControls?.metrics);
    await point(180, 550, false);
    await point(180, 550, true);
    await point(180, 280, true);
    await page.waitForFunction(() => document.getElementById('mode-2d').scrollTop > 80);
    await point(180, 280, false);

    await page.goto(base + '/index.html?mode=3d', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.portfolioHandControls?.metrics && controls?.enabled);
    await page.evaluate(() => {
        controls.autoRotate = false;
        controls.addEventListener('start', () => { window.orbitStarted = true; });
        controls.addEventListener('change', () => { if (window.orbitStarted) window.orbitMoved = true; });
    });
    await point(160, 460, false);
    await point(160, 460, true);
    await point(260, 490, true);
    await page.waitForFunction(() => window.orbitMoved);
    await point(260, 490, false);
    async function setMode(mode) {
        await page.locator('#btn-controls-toggle').click();
        await page.locator('#btn-open-settings').click();
        await page.getByRole('button', { name: 'Controls', exact: true }).click();
        await page.getByLabel('Gesture Mode').selectOption(mode);
        await page.locator('#btn-close-settings').click();
    }
    async function pair(x, y, span, pinch, reverse = false) {
        await page.evaluate(({ x, y, span, pinch, reverse }) => {
            const hands = [x - span / 2, x + span / 2].map(px => ({ x: 0.5, pinch,
                tip: { x: 0.9 - px * 0.8 / innerWidth, y: 0.1 + y * 0.8 / innerHeight } }));
            window.testHand = reverse ? hands.reverse() : hands;
        }, { x, y, span, pinch, reverse });
        await page.waitForFunction(pinch => document.querySelector('.hand-cursor.two-hands')?.classList.contains('pinched') === pinch, pinch);
    }
    await setMode('pan');
    const target = await page.evaluate(() => controls.target.toArray());
    await point(160, 390, false);
    await point(160, 390, true);
    await point(220, 390, true);
    await point(220, 390, false);
    assert.notDeepEqual(await page.evaluate(() => controls.target.toArray()), target);
    await setMode('zoom');
    const distance = () => page.evaluate(() => camera.position.distanceTo(controls.target));
    const beforeZoom = await distance();
    await point(180, 420, false);
    await point(180, 420, true);
    await point(180, 370, true);
    await point(180, 370, false);
    assert.ok(await distance() < beforeZoom);
    await setMode('two');
    await pair(180, 330, 90, false);
    await pair(180, 330, 90, true);
    const beforePair = await distance();
    const pairTarget = await page.evaluate(() => controls.target.toArray());
    await pair(210, 335, 65, true, true);
    await page.waitForFunction(d => camera.position.distanceTo(controls.target) > d * 1.1, beforePair);
    assert.notDeepEqual(await page.evaluate(() => controls.target.toArray()), pairTarget);
    await pair(210, 335, 65, false);
    assert.equal(await page.evaluate(() => testHandLimit), 2);
    await setMode('page');
    await page.waitForFunction(() => testHandLimit === 1);
    await page.evaluate(() => { window.testHand = null; window.handleNav('portfolios/astronomy/index.html', true, true); });
    const galleryMenu = album.locator('#controls-toggle');
    await galleryMenu.waitFor();
    // Tap the actual gallery menu through its same-origin frame.
    const menuBox = await galleryMenu.boundingBox();
    const mx = menuBox.x + menuBox.width / 2, my = menuBox.y + menuBox.height / 2;
    await point(mx, my, false);
    await point(mx, my, true);
    await point(mx, my, false);
    await album.locator('#toggleSettings').click();
    await album.getByRole('button', { name: 'Controls', exact: true }).click();
    async function pinchControl(locator) {
        await locator.scrollIntoViewIfNeeded();
        const rect = await locator.boundingBox();
        const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
        await point(x, y, false);
        await point(x, y, true);
        await point(x, y, false);
    }
    await pinchControl(album.getByLabel('Tracking Engine'));
    await pinchControl(album.getByRole('button', { name: 'CPU', exact: true }));
    await page.waitForFunction(() => document.querySelector('.hand-preview').dataset.delegate === 'CPU');
    assert.equal(await page.evaluate(() => testStreams.length), 1);
    await album.getByLabel('Gesture Mode').selectOption('two');
    await album.locator('#closeSettings').click();
    await page.evaluate(() => {
        window.testHand = null;
        const app = document.querySelector('#exhibit-iframe').contentWindow.galleryApp;
        if (app.mode !== '2D') app.switchMode('2D');
        app.selectImage(0, true);
    });
    const overlay = album.locator('#full-image-container .input-overlay');
    await overlay.waitFor();
    const photo = await overlay.boundingBox();
    const px = photo.x + photo.width / 2, py = photo.y + photo.height / 2;
    await pair(px, py, 75, false);
    await pair(px, py, 75, true);
    await pair(px + 20, py, 145, true, true);
    await page.waitForFunction(() => document.querySelector('#exhibit-iframe').contentDocument.querySelector('#full-image-container').isZoomed());
    await pair(px, py, 145, false);
    console.log('One-hand pan and zoom and two-hand pinch gestures move the scene and the album photo.');
    console.log('Hand pointing opens controls, scrolls the page and rotates the 3D scene. Album Settings controls the same camera.');
    console.log('GPU is tried first and CPU takes over after GPU startup or frame-processing failure.');
    console.log('Homepage starts tracking, gestures select and open an album, one stream controls photos, and tracking restarts on reload or after backgrounding.');
} finally {
    await browser.close();
}
