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
                createFromOptions(fileset, { baseOptions: { delegate } }) {
                    window.testDelegates.push(delegate);
                    if (delegate === 'GPU' && window.failGPUInit) throw Error('GPU unavailable');
                    return { close() {}, detectForVideo() {
                        if (delegate === 'GPU' && window.failGPUFrame) throw Error('GPU context lost');
                        const hand = window.testHand;
                        if (!hand) return { landmarks: [] };
                        if (hand.swipe) hand.x = Math.min(0.85, hand.x + 0.085);
                        const points = Array.from({ length: 21 }, () => ({ x: hand.x, y: 0.5 }));
                        points[5].x += 0.05; points[17].x -= 0.05;
                        points[8].x += hand.pinch ? 0.01 : 0.08;
                        if (hand.tip) {
                            points[8] = hand.tip;
                            points[4] = { x: hand.tip.x + (hand.pinch ? 0.01 : 0.08), y: hand.tip.y };
                        }
                        return { landmarks: [points] };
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
    await page.getByLabel('Frame Rate', {exact:true}).fill('10');
    await page.getByRole('button', {name:'Apply Webcam Settings'}).click();
    await page.waitForFunction(() => window.portfolioHandControls.metrics.includes('640 × 480 at 10 FPS'));
    await page.getByLabel('Resolution', {exact:true}).selectOption('auto');
    await page.getByLabel('Frame Rate', {exact:true}).fill('');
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
    console.log('Hand pointing opens controls, scrolls the page and rotates the 3D scene. Album Settings controls the same camera.');
    console.log('GPU is tried first and CPU takes over after GPU startup or frame-processing failure.');
    console.log('Homepage starts tracking, gestures select and open an album, one stream controls photos, and tracking restarts on reload or after backgrounding.');
} finally {
    await browser.close();
}
