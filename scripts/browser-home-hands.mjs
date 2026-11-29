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
                createFromOptions() {
                    return { close() {}, detectForVideo() {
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
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !!window.portfolioHandControls);
    assert.equal(await page.evaluate(() => testStreams.length), 0);
    console.log('Homepage starts tracking, gestures select and open an album, one stream controls photos, and Stop Camera survives reload.');
} finally {
    await browser.close();
}
