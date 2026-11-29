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
                        return { landmarks: [points] };
                    }};
                }
            };`,
    }));
    await page.goto(base + '/index.html?mode=3d', { waitUntil: 'domcontentloaded' });
    await page.locator('.hand-preview canvas').waitFor({ state: 'visible' });
    assert.equal(await page.evaluate(() => testStreams.length), 1);
    assert.deepEqual(await page.evaluate(() => testDelegates), ['GPU']);
    await page.evaluate(() => { window.failGPUFrame = true; });
    await page.waitForFunction(() => document.querySelector('.hand-preview').dataset.delegate === 'CPU');
    assert.deepEqual(await page.evaluate(() => testDelegates), ['GPU', 'CPU']);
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
        await page.locator('.hand-preview[data-delegate="GPU"] canvas').waitFor({ state: 'visible', timeout: 12000 });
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
    console.log('GPU is tried first and CPU takes over after GPU startup or frame-processing failure.');
    console.log('Homepage starts tracking, gestures select and open an album, one stream controls photos, and tracking restarts on reload or after backgrounding.');
} finally {
    await browser.close();
}
