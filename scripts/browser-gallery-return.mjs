import assert from 'node:assert/strict';
import { chromium } from '../.cache/browser/node_modules/playwright/index.mjs';

const base = process.env.SITE_URL || 'http://127.0.0.1:8765/build';
const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true,
});
try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
    const page = await context.newPage();
    await page.route('**/fulls/**', route => route.fulfill({ path: 'assets/photographer.jpg', contentType: 'image/jpeg' }));
    for (const gallery of ['astronomy', 'landscape', 'wildlife', 'planes', 'food']) {
        for (const mode of ['2d', '3d']) {
            await page.goto(`${base}/portfolios/${gallery}/index.html?mode=${mode}`, { waitUntil: 'domcontentloaded' });
            const back = page.getByRole('link', { name: 'Back To Portfolio' });
            assert.ok(await back.isVisible());
            assert.ok((await back.boundingBox()).height >= 44);
            await back.click();
            await page.waitForURL(`${base}/index.html?mode=${mode}`);
            await page.waitForFunction(is3D => state.is3D === is3D && state.hasExplored, mode === '3d');
        }
        console.log(`${gallery} returns to the originating view without a saved preference`);
    }
    await page.goto(`${base}/portfolios/astronomy/immersive.html`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('link', { name: 'Back To Portfolio' }).click();
    await page.waitForURL(`${base}/index.html?mode=2d`);
    // A shared link works even without JavaScript or a previous history entry.
    const plain = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 320, height: 568 } });
    const direct = await plain.newPage();
    await direct.goto(`${base}/portfolios/food/index.html`, { waitUntil: 'domcontentloaded' });
    await direct.getByRole('link', { name: 'Back To Portfolio' }).click();
    await direct.waitForURL(`${base}/index.html?return=1`);
    console.log('Immersive viewer and direct links without JavaScript return home');
    const desktop = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
    const host = await desktop.newPage();
    await host.goto(`${base}/index.html?mode=2d`, { waitUntil: 'domcontentloaded' });
    await host.evaluate(() => {
        window.returnToMainProbe = true;
        handleNav('./portfolios/astronomy/index.html', true);
    });
    const embeddedReturn = host.frameLocator('#exhibit-iframe').getByRole('link', { name: 'Back To Main Page' });
    // Wait for the outer frame to finish sliding past the hand controls.
    await host.waitForFunction(() => Math.abs(els.iframe.getBoundingClientRect().top) < 1);
    await embeddedReturn.click();
    await host.waitForFunction(() => !els.iframeOverlay.classList.contains('active') && !state.isPaused);
    assert.equal(await host.evaluate(() => window.returnToMainProbe), true);
    assert.equal(await host.evaluate(() => state.is3D), false);
    assert.equal(host.url(), `${base}/index.html?mode=2d`);
    console.log('Iframe return closes the gallery and reveals the existing main page');

    for (const visitor of [page, host]) {
        const errors = [];
        visitor.on('pageerror', error => errors.push(error.message));
        for (const is3D of [true, false]) {
            const saved = is3D ? '3d' : '2d';
            const opposite = is3D ? '2d' : '3d';
            await visitor.goto(`${base}/index.html?mode=${opposite}`, { waitUntil: 'domcontentloaded' });
            const skip = visitor.locator('#btn-skip-intro');
            if (await skip.isVisible()) await skip.click();
            await visitor.locator('#btn-controls-toggle').click();
            await visitor.locator('#btn-open-settings').click();
            await visitor.locator('[data-tab="general"]').click();
            await visitor.locator('#toggle-3d-mode').click();
            assert.equal(new URL(visitor.url()).searchParams.get('mode'), saved);
            await visitor.locator('#btn-close-settings').click();

            // A shared link is a temporary override. Back must honor Settings.
            await visitor.goto(`${base}/index.html?mode=${opposite}`, { waitUntil: 'domcontentloaded' });
            assert.equal(await visitor.evaluate(() => state.is3D), !is3D);
            await visitor.goto(`${base}/contact.html`, { waitUntil: 'domcontentloaded' });
            await visitor.goBack({ waitUntil: 'domcontentloaded' });
            const checkHome = async () => {
                await visitor.waitForURL(`${base}/index.html?mode=${saved}`);
                await visitor.waitForFunction(mode => state.hasExplored && state.is3D === mode, is3D);
                assert.equal(await visitor.locator('#toggle-3d-mode').getAttribute('aria-checked'), String(is3D));
                assert.equal(await visitor.locator('#mode-2d.active').count(), is3D ? 0 : 1);
                await visitor.locator('#welcome-screen').waitFor({ state: 'hidden', timeout: 2500 });
            };
            await checkHome();
            await visitor.evaluate(() => {
                toggleMode(!state.is3D);
                handleNav('./about.html', true, true);
            });
            await visitor.waitForFunction(() => Math.abs(els.iframe.getBoundingClientRect().top) < 1);
            await visitor.frameLocator('#exhibit-iframe').getByRole('link', { name: 'Back To Main Page' }).click();
            await visitor.waitForFunction(() => !els.iframeOverlay.classList.contains('active') && !state.isPaused);
            await checkHome();
            for (const path of ['about.html', 'contact.html', 'license.html', 'portfolios/food/index.html', 'portfolios/food/immersive.html', 'portfolios/food/license.html']) {
                await visitor.goto(`${base}/${path}?mode=${opposite}`, { waitUntil: 'domcontentloaded' });
                await visitor.getByRole('link', { name: 'Back To Portfolio' }).first().click();
                await checkHome();
            }
            console.log(`${visitor.viewportSize().width}px restored ${saved} through browser Back and standalone return links`);
        }
        assert.deepEqual(errors, []);
    }
} finally {
    await browser.close();
}
