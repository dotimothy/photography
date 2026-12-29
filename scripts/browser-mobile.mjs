/** Run against the source homepage with the browser dependencies in .cache/browser. */
import assert from 'node:assert/strict';
import { chromium } from '../.cache/browser/node_modules/playwright/index.mjs';

const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true,
});
const base = process.env.SITE_URL || 'http://127.0.0.1:8765';
// Tap a key drawn on the camera's display, at its projected position on the phone screen.
async function lcdTap(page, label) {
    const key = await page.evaluate(label => cameraControlRects().find(zone => zone.label === label), label);
    assert.ok(key, `Missing camera key: ${label}`);
    assert.ok(key.w >= 44 && key.h >= 44, `${label} projects to ${Math.round(key.w)}x${Math.round(key.h)}`);
    await page.touchscreen.tap(key.x + key.w / 2, key.y + key.h / 2);
}
try {
    for (const width of [320, 390, 768]) {
        const context = await browser.newContext({ viewport: { width, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.route('**/portfolios/*/thumbs/*', route => route.fulfill({ path: 'assets/photographer.jpg', contentType: 'image/jpeg' }));
        await page.addInitScript(() => localStorage.setItem('mode3d', 'true'));
        await page.goto(base, { waitUntil: 'domcontentloaded' });
        assert.equal(await page.evaluate(() => state.is3D), false);
        assert.ok(await page.locator('#space-canvas').isVisible());
        assert.equal(await page.locator('.hand-launcher').isVisible(), false);
        assert.equal(await page.evaluate(() => window.portfolioHandControls.active), false);
        const proceed = page.getByRole('button', { name: 'Continue', exact: true });
        assert.equal(await proceed.getAttribute('title'), 'Continue');
        if (width === 390) {
            // Rotate mid-flight and check that the title and Continue button still fit.
            await page.setViewportSize({width: 568, height: 320});
            await page.waitForFunction(() => {
                const canvas = document.getElementById('space-canvas');
                return canvas.width > canvas.height && Number(getComputedStyle(document.querySelector('.warp-sub')).opacity) > .9;
            }, null, {timeout: 4000});
            const title = await page.locator('.warp-text').boundingBox();
            const byline = await page.locator('.warp-sub').boundingBox();
            const button = await proceed.boundingBox();
            assert.ok(title.x >= 0 && title.x + title.width <= 568);
            assert.ok(byline.y + byline.height < button.y && button.y + button.height <= 320);
            await page.setViewportSize({width, height: 844});
        } else await proceed.click();
        await page.locator('#space-intro').waitFor({ state: 'hidden', timeout: 7000 });
        assert.equal(await page.locator('#mode-3d canvas').count(), 0);
        const welcome = page.locator('#welcome-screen');
        assert.ok(await welcome.isVisible());
        assert.ok(await welcome.locator('.welcome-buttons + .social-row').count());
        const navigation = await welcome.locator('.welcome-buttons').boundingBox();
        const socials = await welcome.locator('.social-row').boundingBox();
        assert.ok(navigation.y + navigation.height <= socials.y, 'Navigation appears above social links');
        assert.ok(await welcome.locator('#welcome-watermark.revealing').isVisible());
        assert.ok(await welcome.getByRole('button', { name: 'About Me', exact: true }).isVisible());
        const booking = welcome.locator('.welcome-buttons').getByRole('link', { name: 'Book Me', exact: true });
        assert.ok(await booking.isVisible());
        assert.equal(await booking.getAttribute('href'), './contact.html');
        assert.equal(await booking.getAttribute('title'), 'Book Me');
        await welcome.getByRole('button', {name:'Explore Portfolio'}).tap();
        assert.ok(await page.locator('.phone-hero').isVisible());
        await page.getByRole('button', { name: 'Explore Galleries' }).click();
        await page.waitForFunction(() => document.querySelector('#mode-2d').scrollTop > 0);
        assert.equal(await page.locator('#gallery-heading').evaluate(el => el === document.activeElement), true);
        await page.getByRole('button', { name: '3D Camera' }).click();
        assert.equal(await page.evaluate(() => state.is3D), true);
        assert.equal(await page.evaluate(() => state.hasExplored), true);
        assert.equal(await page.locator('#welcome-screen').isVisible(), false);
        // Browse the collection strip, then operate the camera itself.
        assert.equal(await page.locator('#btn-controls-toggle').isVisible(), true);
        assert.equal(await page.locator('.camera-strip button').count(), 5);
        assert.equal(await page.locator('.mobile-step-back').isVisible(), false);
        await page.waitForFunction(() => lastCameraPhoto?.image && !cameraPhotoBusy);
        assert.equal(await page.evaluate(() => cameraDisplay), 'photo');
        await page.getByRole('button', {name:'Preview Food'}).tap();
        await page.waitForFunction(() => lastCameraPhoto?.gallery === 'food' && !cameraPhotoBusy);
        assert.equal(await page.locator('#shot-gallery').textContent(), 'Food Gallery');
        await page.locator('#fit-camera').tap();
        // Discover photos on the camera display without leaving the scene.
        await page.route('**/portfolios/*/fulls/*', route => route.fulfill({ path: 'assets/photographer.jpg', contentType: 'image/jpeg' }));
        await page.waitForFunction(() => !cameraTravel);
        await lcdTap(page, 'CAMERA SCREEN');
        await page.waitForFunction(() => lastCameraPhoto?.image && !cameraPhotoBusy && !cameraTravel);
        assert.equal(await page.evaluate(() => cameraInspection), 'screen');
        await page.locator('.mobile-step-back').click();
        await page.waitForFunction(() => !cameraInspection && !cameraTravel);
        assert.equal(await page.evaluate(() => state.is3D), true);
        // Choosing a collection happens on the camera's Home page.
        await lcdTap(page, 'CAMERA SCREEN');
        await page.waitForFunction(() => cameraInspection === 'screen' && !cameraTravel);
        await lcdTap(page, 'HOME');
        await page.waitForFunction(() => cameraDisplay === 'menu' && !cameraTravel);
        await lcdTap(page, 'FOOD / FULL GALLERY');
        await page.waitForURL('**/portfolios/food/index.html?*');
        await page.goBack({ waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => !cameraInspection && !cameraTravel);
        await page.locator('#btn-controls-toggle').click();
        await page.locator('#btn-home').click();
        assert.equal(await page.evaluate(() => state.is3D), false);
        assert.equal(await page.locator('.mobile-browse-button').isVisible(), true);
        assert.equal(await page.locator('#mode-2d').evaluate(el => el.scrollWidth > innerWidth), false);
        assert.equal(await page.locator('.nav-card').count(), 6);
        const menu = page.locator('#btn-controls-toggle');
        await menu.click();
        assert.equal(await menu.getAttribute('aria-expanded'), 'true');
        await page.keyboard.press('Escape');
        assert.equal(await menu.getAttribute('aria-expanded'), 'false');
        await menu.click();
        await page.locator('#btn-open-settings').click();
        assert.equal(await menu.getAttribute('aria-expanded'), 'false');
        for (const tab of ['general', 'controls', 'rendering', 'ai', 'voice', 'debug']) {
            await page.locator(`[data-tab="${tab}"]`).click();
            assert.equal(await page.locator('.settings-modal').evaluate(el => el.scrollWidth > el.clientWidth), false, `${width}px ${tab} overflow`);
            await page.locator('#btn-close-settings').click();
            await menu.click();
            await page.locator('#btn-open-settings').click();
        }
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => !document.querySelector('#settings-overlay').classList.contains('visible'));
        await menu.click();
        await page.locator('#btn-open-settings').click();
        await page.locator('[data-tab="controls"]').click();
        const shortcut = page.getByRole('checkbox', { name: 'Show Hand Tracking Button' });
        assert.equal(await shortcut.isChecked(), false);
        await shortcut.check();
        assert.equal(await page.locator('.hand-launcher').isVisible(), true);
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => window.portfolioHandControls);
        assert.equal(await page.locator('.hand-launcher').isVisible(), true);
        await menu.click();
        await page.locator('#btn-open-settings').click();
        await page.locator('[data-tab="controls"]').click();
        assert.equal(await shortcut.isChecked(), true);
        await shortcut.uncheck();
        await page.locator('#btn-close-settings').click();
        assert.equal(await page.locator('.hand-launcher').isVisible(), false);
        assert.equal(await page.evaluate(() => window.portfolioHandControls.active), false);
        // Exercise a real collection link and browser Back, without an iframe.
        await page.locator('.nav-card').filter({ hasText: 'Astronomy' }).click();
        await page.waitForURL(/portfolios\/astronomy\//);
        assert.match(page.mainFrame().url(), /portfolios\/astronomy\//);
        await page.goBack({ waitUntil: 'domcontentloaded' });
        assert.ok(await page.locator('#mode-2d').evaluate(el => el.classList.contains('active')));
        // The camera stays accessible from the gallery list.
        await page.locator('.mobile-browse-button').click();
        assert.equal(await page.evaluate(() => state.is3D), true);
        assert.equal(await page.locator('#welcome-screen').isVisible(), false);
        assert.deepEqual(errors, []);
        console.log(`Mobile browsing, settings, history and mode switching passed at ${width}px`);
        await context.close();
    }
} finally {
    await browser.close();
}
