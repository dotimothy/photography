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
        localStorage.setItem('portfolioHandTrackingAutoStart', 'on');
        sessionStorage.setItem('portfolioHandControls', 'on');
        localStorage.setItem('portfolioHandGestureMode', 'shortcuts'); // Older sessions use the unified controls too.
        window.testStreams = [];
        window.testDelegates = [];
        window.testModelRequests = 0;
        const fetchResource = window.fetch.bind(window);
        window.fetch = (url, options) => {
            if (!String(url).endsWith('/hand_landmarker.task')) return fetchResource(url, options);
            window.testModelRequests++;
            const stream = new ReadableStream({
                start(controller) {
                    controller.enqueue(Uint8Array.of(1, 2));
                    const finish = () => {
                        controller.enqueue(Uint8Array.of(3, 4));
                        controller.close();
                    };
                    if (sessionStorage.getItem('testedHandDownload')) finish();
                    else {
                        sessionStorage.setItem('testedHandDownload', 'yes');
                        window.completeHandDownload = finish;
                    }
                }
            });
            return Promise.resolve(new Response(stream, { headers: { 'Content-Length': '4' } }));
        };
        navigator.mediaDevices.getUserMedia = async constraints => {
            window.requestedVideo = constraints.video;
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
                createFromOptions(fileset, { numHands, baseOptions: { delegate, modelAssetBuffer } }) {
                    if (modelAssetBuffer?.join() !== '1,2,3,4') throw Error('Missing hand model bytes');
                    window.testHandLimit = numHands;
                    window.testDelegates.push(delegate);
                    if (delegate === 'GPU' && window.failGPUInit) throw Error('GPU unavailable');
                    return { close() {}, setOptions(options) { window.testHandLimit = options.numHands; }, detectForVideo(video) {
                        if (delegate === 'GPU' && window.failGPUFrame) throw Error('GPU context lost');
                        // Start each session with a neutral hand before steering.
                        if (window.testHand && !window.neutralSeen && !window.portfolioHandControls.calibrated) {
                            window.neutralSeen = true;
                            const hand = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5 }));
                            hand[5].x += 0.05; hand[17].x -= 0.05;
                            hand[8].x += 0.08;
                            return { landmarks: [hand] };
                        }
                        const input = window.testHand;
                        window.handFrameCount = window.detectedTestHand === input ? window.handFrameCount + 1 : 1;
                        window.detectedTestHand = input;
                        if (window.dropOneFrame) {
                            window.dropOneFrame = false;
                            queueMicrotask(() => { window.heldDuringDropout = Boolean(document.querySelector('.hand-cursor.pinched')); });
                            return { landmarks: [] };
                        }
                        const hands = !input ? [] : Array.isArray(input) ? input : [input];
                        const landmarks = hands.slice(0, window.testHandLimit).map(hand => {
                            const points = Array.from({ length: 21 }, () => ({ x: hand.x, y: 0.5 }));
                            points[5].x += 0.05; points[17].x -= 0.05;
                            points[8].x += hand.pinch ? 0.01 : 0.08;
                            // Pose changes are independent of whole-hand motion.
                            const tip = hand.cursor ? {
                                x: points[5].x + 0.01,
                                y: points[5].y + (-0.55 + (hand.bend || 0) / innerHeight) * 0.1 * video.videoWidth / video.videoHeight
                            } : hand.tip;
                            if (tip) {
                                points[8] = { ...tip };
                                points[4] = { x: tip.x + (hand.thumbOffset ?? (hand.pinch ? 0.01 : 0.08)), y: tip.y };
                                points[12] = { x: points[4].x + (hand.middle ? 0.01 : 0.09), y: tip.y };
                                if (hand.curl !== undefined) {
                                    // Bend the final joint back toward the palm. Keep total finger length constant.
                                    const reach = hand.curl === 0 ? 1 : 0.94 - 0.5 * hand.curl;
                                    const bend = (1 + reach) / 2;
                                    for (const base of [5, 9, 13, 17]) {
                                        const knuckle = points[base];
                                        const end = base === 5 ? tip : { x: knuckle.x, y: knuckle.y - 0.11 };
                                        for (let joint = 1; joint <= 3; joint++) {
                                            const fraction = [0, bend / 2, bend, reach][joint];
                                            points[base + joint] = { x: knuckle.x + (end.x - knuckle.x) * fraction,
                                                y: knuckle.y + (end.y - knuckle.y) * fraction };
                                        }
                                    }
                                    if (hand.curl === 1) points[4] = { ...points[8] };
                                }
                                if (window.injectBadLandmarks) {
                                    window.injectBadLandmarks = false;
                                    points[8].y += 0.12;
                                    points[4] = { ...points[8] };
                                    queueMicrotask(() => {
                                        const cursor = document.querySelector('.hand-cursor');
                                        window.glitchResult = [cursor.style.left, cursor.style.top, cursor.classList.contains('pinched')];
                                    });
                                }
                            }
                            if (hand.sweep) {
                                hand.started ??= performance.now();
                                const t = performance.now() - hand.started;
                                // Four open fingers travel with the palm, then the hand returns to rest.
                                for (const tip of [12, 16, 20]) points[tip].y -= 0.16;
                                const reach = Math.min(1, Math.max(0, (t - 180) / 280), Math.max(0, (730 - t) / 220));
                                for (const p of points) p.x += hand.sweep * 0.16 * reach;
                            }
                            if (hand.cursor) hand.shift = { x: (0.5 - hand.cursor.x / innerWidth) / 3.5, y: (hand.cursor.y / innerHeight - 0.5) / 3 };
                            if (hand.shift) for (const p of points) { p.x += hand.shift.x; p.y += hand.shift.y; }
                            return points;
                        });
                        return { landmarks };
                    }};
                }
            };`,
    }));
    async function expectTrackingOff() {
        await page.waitForFunction(() => !!window.portfolioHandControls);
        assert.deepEqual(await page.evaluate(() => [portfolioHandControls.active, window.requestedVideo, testModelRequests]), [false, undefined, 0]);
    }
    for (const path of ['/index.html?mode=2d', '/about.html?hands=0', '/portfolios/food/index.html']) {
        await page.goto(base + path, { waitUntil: 'domcontentloaded' });
        await expectTrackingOff();
    }
    await page.goto(base + '/index.html?mode=2d&hands=1', { waitUntil: 'domcontentloaded' });
    const launcher = page.locator('#btn-hand-controls');
    const model = page.locator('[data-hand-settings] .hand-model');
    await launcher.getByText('Downloading Hand Model · 50%').waitFor();
    assert.match(await model.textContent(), /Downloading · 50% · 2 B of 4 B/);
    assert.equal(await model.locator('progress').evaluate(el => el.position), 0.5);
    await page.evaluate(() => window.completeHandDownload());
    await page.waitForFunction(() => window.portfolioHandControls?.metrics.includes(' FPS'));
    assert.deepEqual(await page.evaluate(() => requestedVideo), {
        facingMode: 'user', width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 },
    });
    assert.equal(await launcher.getAttribute('aria-expanded'), 'false');
    const box = await launcher.boundingBox();
    assert.ok(box.x < 25 && box.y + box.height > 770);
    async function point(x, y, pinch, middle = false) {
        await page.evaluate(({x,y,pinch,middle}) => {
            window.testHand = { x: 0.5, cursor: { x, y }, pinch, middle };
        }, {x,y,pinch,middle});
        await page.waitForFunction(({ x, y, pinch }) => {
            const cursor = document.querySelector('.hand-cursor');
            return window.detectedTestHand === window.testHand && window.handFrameCount >= 2 && cursor?.classList.contains('pinched') === pinch &&
                Math.hypot(parseFloat(cursor.style.left) - Math.max(0, Math.min(innerWidth - 1, x)), parseFloat(cursor.style.top) - Math.max(0, Math.min(innerHeight - 1, y))) < (pinch ? 7 : 3);
        }, { x, y, pinch: pinch || middle });
    }
    async function selectTool(name) {
        const button = page.locator('.hand-tools').getByRole('button', { name, exact: true });
        await button.click();
        assert.equal(await button.getAttribute('aria-pressed'), 'true');
    }
    async function handPose(x, y, curl) {
        await page.evaluate(({ x, y, curl }) => {
            window.testHand = { x: 0.5, cursor: { x, y }, curl };
        }, { x, y, curl });
        await page.waitForFunction(() => window.detectedTestHand === window.testHand && window.handFrameCount >= 4);
    }
    async function pinchControl(locator) {
        await locator.scrollIntoViewIfNeeded();
        const rect = await locator.boundingBox();
        const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
        await point(x, y, false);
        await point(x, y, true);
        await point(x, y, false);
    }
    async function aimAt(locator) {
        await locator.scrollIntoViewIfNeeded();
        const rect = await locator.boundingBox();
        // A relaxed hand that never crosses the pinch thresholds.
        await pinchSample(rect.x + rect.width / 2, rect.y + rect.height / 2, 0.047);
    }
    async function pinchSample(x, y, thumbOffset, bend = 0) {
        await page.evaluate(({ x, y, thumbOffset, bend }) => {
            window.testHand = { x: 0.5, cursor: { x, y }, thumbOffset, bend };
        }, { x, y, thumbOffset, bend });
        await page.waitForFunction(() => window.detectedTestHand === window.testHand && window.handFrameCount >= 3);
    }
    // Start from a relaxed hand, then steer Menu → Settings with the whole hand.
    assert.equal(await page.evaluate(() => portfolioHandControls.advancedGestures), false);
    async function steer(x, y, pinch) {
        await page.evaluate(({x, y, pinch}) => {
            window.testHand = { x: 0.5, pinch, shift: { x: (0.5 - x / innerWidth) / 3.5, y: (y / innerHeight - 0.5) / 3 } };
        }, {x, y, pinch});
        await page.waitForFunction(() => window.detectedTestHand === window.testHand && window.handFrameCount >= 3);
    }
    const sizeAtStart = page.viewportSize();
    await steer(sizeAtStart.width / 2, sizeAtStart.height / 2, false);
    const basicMenu = page.locator('#btn-controls-toggle');
    for (const target of [basicMenu, page.locator('#btn-open-settings')]) {
        const rect = await target.boundingBox();
        assert.ok(rect.height >= 56);
        await steer(rect.x + rect.width / 2, rect.y + rect.height / 2, true);
        assert.equal(await page.locator('.hand-cursor.pinched').count(), 0);
        if (target === basicMenu) await page.waitForFunction(() => document.getElementById('btn-controls-toggle').getAttribute('aria-expanded') === 'true');
        else await page.locator('#settings-overlay.visible').waitFor();
    }
    await page.evaluate(() => { window.testHand = null; });
    await page.locator('#settings-overlay [data-tab="controls"]').click();
    await page.locator('[data-advanced-gestures]').check();
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => portfolioHandControls?.ready && portfolioHandControls.advancedGestures);
    const lx = box.x + box.width / 2, ly = box.y + box.height / 2;
    assert.equal(await launcher.getAttribute('data-tracking'), 'active');
    assert.equal(await launcher.locator('.hand-tracking-badge').innerText(), 'ON');
    await point(lx + 18, ly, false);
    assert.equal(await launcher.evaluate(el => el.hasAttribute('data-hand-hover')), true);
    const cursorPosition = () => page.locator('.hand-cursor').evaluate(el => [el.style.left, el.style.top]);
    const initialAim = await cursorPosition();
    for (const offset of [2, -2, 1, 0]) {
        await point(lx + 18 + offset, ly, false);
        const current = await cursorPosition();
        assert.ok(current.every((v, i) => Math.abs(parseFloat(v) - parseFloat(initialAim[i])) < 3));
    }
    let steady = await cursorPosition();
    await page.evaluate(() => { window.injectBadLandmarks = true; });
    await page.waitForFunction(() => window.glitchResult);
    assert.deepEqual(await page.evaluate(() => window.glitchResult), [...steady, false]);
    assert.match(await page.locator('.hand-tooltip').innerText(), /Active/);
    await page.evaluate(() => {
        window.launcherClicks = 0;
        document.querySelector('#btn-hand-controls').addEventListener('click', () => launcherClicks++);
    });
    await point(lx + 18, ly, true);
    await page.evaluate(() => { window.dropOneFrame = true; });
    await page.waitForFunction(() => window.heldDuringDropout !== undefined);
    assert.equal(await page.evaluate(() => window.heldDuringDropout), true);
    await point(lx + 18, ly, true);
    await page.evaluate(() => { window.testHand = null; });
    await page.waitForFunction(() => !document.querySelector('[data-hand-hover]') && !document.querySelector('.hand-cursor'));
    await point(lx + 18, ly, false);
    assert.equal(await page.evaluate(() => launcherClicks), 0);
    steady = await cursorPosition();
    // Drift off the upper edge before pinching. The outline, cursor and click stay together.
    await pinchSample(lx + 18, box.y - 12, 0.08);
    assert.equal(await launcher.getAttribute('data-hand-hover'), '');
    assert.deepEqual(await cursorPosition(), steady);
    // Closing the pinch nudges the fingertip off the button. Keep the hovered target.
    await pinchSample(lx + 28, ly, 0.01);
    assert.deepEqual(await cursorPosition(), steady);
    // Opening the hand can move the fingertip farther from the original button.
    await point(lx + 110, ly, false);
    await page.waitForFunction(() => document.getElementById('btn-hand-controls').getAttribute('aria-expanded') === 'true');
    assert.equal(await page.evaluate(() => launcherClicks), 1);
    await page.evaluate(() => { window.testHand = null; });
    await page.locator('.hand-preview canvas').waitFor({ state: 'visible' });
    assert.equal(await page.evaluate(() => testStreams.length), 1);
    assert.deepEqual(await page.evaluate(() => testDelegates), ['GPU']);
    const preview = page.locator('.hand-preview');
    const previewRect = await preview.boundingBox();
    assert.ok(previewRect.width >= 350 && previewRect.x + previewRect.width <= 390);
    for (const width of [1024, 390]) {
        await page.setViewportSize({ width, height: 844 });
        const buttons = await preview.locator('.hand-preview-actions button').evaluateAll(nodes =>
            nodes.map(node => node.getBoundingClientRect().toJSON()));
        assert.equal(buttons.length, 4);
        assert.equal(buttons[0].x, buttons[2].x);
        assert.equal(buttons[1].x, buttons[3].x);
        assert.equal(buttons[0].y, buttons[1].y);
        assert.equal(buttons[2].y, buttons[3].y);
        assert.ok(buttons[1].x > buttons[0].x && buttons[2].y > buttons[0].y);
        assert.ok(buttons.every(b => Math.abs(b.width - buttons[0].width) < 1 && b.height === buttons[0].height));
    }
    const tutorial = preview.getByRole('button', { name: 'One-Hand Tutorial' });
    const recenter = preview.getByRole('button', { name: 'Recenter Cursor' });
    const first = await tutorial.boundingBox(), next = await recenter.boundingBox();
    await point(first.x + first.width - 5, first.y + first.height / 2, false);
    // The neighbour starts inside the sticky margin. Deliberate aim must reach it.
    await point(next.x + 5, next.y + next.height / 2, false);
    assert.equal(await recenter.getAttribute('data-hand-hover'), '');
    await point(first.x + first.width / 2, first.y + first.height - 4, false);
    // Finish a dwell just beyond the lower edge, in the gap between rows.
    await pinchSample(first.x + first.width / 2, first.y + first.height + 3, 0.08);
    assert.equal(await tutorial.getAttribute('data-hand-hover'), '');
    const guide = page.getByRole('dialog', { name: 'One-Hand Tutorial' });
    // The test browser requests reduced motion. Playback starts on request.
    await pinchControl(guide.getByRole('button', { name: 'Play Animation' }));
    const demo = guide.locator('canvas');
    const initialFrame = await demo.evaluate(el => el.toDataURL());
    await page.waitForFunction(frame => document.querySelector('.hand-tutorial canvas').toDataURL() !== frame, initialFrame);
    await pinchControl(guide.getByRole('button', { name: 'Pause Animation' }));
    for (const heading of ['Scroll and rotate','Turn a page','Zoom and pan','Choose and type']) {
        await pinchControl(guide.getByRole('button', { name: 'Next', exact: true }));
        await guide.getByRole('heading', { name: heading }).waitFor();
    }
    await pinchControl(guide.getByRole('button', { name: 'Done' }));
    await pinchControl(launcher);
    await preview.waitFor({ state: 'hidden' });
    const menu = page.locator('#btn-controls-toggle');
    const homeMenuBox = await menu.boundingBox();
    const menuX = homeMenuBox.x + homeMenuBox.width / 2, menuY = homeMenuBox.y + homeMenuBox.height / 2;
    // Acquire Menu from the empty margin, without first touching the button.
    const nearMenuY = homeMenuBox.y + homeMenuBox.height + 9;
    await pinchSample(menuX, nearMenuY, 0.08);
    await page.waitForFunction(() => document.getElementById('btn-controls-toggle').hasAttribute('data-hand-hover') &&
        parseFloat(document.querySelector('.hand-cursor').style.getPropertyValue('--hand-dwell')) > 0.2);
    // A thumb twitch and an unfinished pinch keep the earned progress.
    for (const gap of [0.075, 0.055, 0.08]) {
        await pinchSample(menuX, nearMenuY, gap);
        assert.ok(await page.locator('.hand-cursor').evaluate(el =>
            el.classList.contains('dwelling') && parseFloat(el.style.getPropertyValue('--hand-dwell')) >= 0.2));
    }
    await page.waitForFunction(() => document.getElementById('btn-controls-toggle').getAttribute('aria-expanded') === 'true');
    await pinchControl(menu);
    assert.equal(await menu.getAttribute('aria-expanded'), 'false');
    await point(menuX, menuY, false);
    // Open a half-finished pinch and point away without activating the button.
    await pinchSample(menuX, menuY + 30, 0.055);
    await point(menuX, menuY + 55, false);
    assert.equal(await menu.getAttribute('aria-expanded'), 'false');
    await point(menuX, menuY, false);
    const buttonAim = await cursorPosition();
    // Bend the index finger down more than a button-height while the gap closes
    // over several frames, holds, then opens. Both hover and cursor stay on Menu.
    for (const [dy, gap] of [[14, 0.07], [34, 0.058], [52, 0.04], [62, 0.025], [78, 0.012], [80, 0.012], [55, 0.04]]) {
        await pinchSample(menuX, menuY, gap, dy);
        assert.deepEqual(await cursorPosition(), buttonAim);
        assert.equal(await menu.getAttribute('data-hand-hover'), '');
        assert.equal(await menu.getAttribute('aria-expanded'), 'false');
    }
    await pinchSample(menuX, menuY, 0.08);
    assert.equal(await menu.getAttribute('aria-expanded'), 'true');
    await aimAt(page.locator('#btn-open-settings'));
    await page.locator('#settings-overlay.visible').waitFor();
    await aimAt(page.locator('[data-tab="rendering"]'));
    const slider = page.locator('#render-star-brightness');
    await slider.scrollIntoViewIfNeeded();
    const sliderBox = await slider.boundingBox();
    const sx = sliderBox.x + sliderBox.width / 3, sy = sliderBox.y + sliderBox.height / 2;
    await point(sx, sy, false);
    await pinchSample(sx, sy + 35, 0.01);
    const initialValue = Number(await slider.inputValue());
    // After contact, moving the held pinch deliberately still drags from the aimed position.
    const slide = sliderBox.width / 3;
    await pinchSample(sx + slide, sy + 35, 0.01);
    await page.waitForFunction(value => Number(document.querySelector('#render-star-brightness').value) > value, initialValue);
    await point(sx + slide, sy, false);
    async function verifySettingsPreview(host) {
        const canvas = host.locator('.hand-settings-preview');
        await canvas.scrollIntoViewIfNeeded();
        await canvas.evaluate(el => new Promise((resolve, reject) => {
            const ctx = el.getContext('2d');
            const deadline = performance.now() + 10000;
            function check() {
                if (ctx.getImageData(1, 1, 1, 1).data[3] === 255) resolve();
                else if (performance.now() > deadline) reject(Error('Settings did not render a webcam frame'));
                else requestAnimationFrame(check);
            }
            check();
        }));
    }
    await pinchControl(page.getByRole('button', { name: 'Controls', exact: true }));
    await verifySettingsPreview(page);
    assert.equal(await launcher.getAttribute('aria-expanded'), 'false');
    assert.match(await model.innerText(), /Loaded Into Memory · 4 B/);
    await page.waitForFunction(() => document.querySelector('[data-hand-rate]').textContent.endsWith(' FPS'));
    assert.match(await page.locator('[data-hand-rate]').innerText(), /[1-9]\d* FPS/);
    assert.match(await page.locator('[data-hand-latency]').innerText(), /\d+\.\d ms\/frame/);
    await page.locator('[data-hand-settings] [data-calibrate]').click();
    await page.getByRole('dialog', { name: 'Calibrate Hand Controls' }).getByRole('button', { name: 'Cancel' }).click();
    const engine = page.getByLabel('Tracking Engine');
    assert.equal(await page.locator('[data-hand-settings]').getByRole('button', { name: 'Recenter Cursor' }).isEnabled(), true);
    await aimAt(engine);
    await aimAt(page.locator('.hand-choices').getByRole('button', { name: 'CPU', exact: true }));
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
    await pinchControl(frameRate);
    await pinchControl(page.locator('.hand-choices button').filter({hasText: 'Custom'}));
    await pinchControl(page.getByLabel('Custom FPS'));
    for (const key of ['Clear', '1', '2', '.', '5', 'Done']) {
        await pinchControl(page.locator('.hand-keyboard').getByRole('button', { name: key, exact: true }));
    }
    await page.getByRole('button', {name:'Apply Webcam Settings'}).click();
    await page.waitForFunction(() => window.portfolioHandControls.camera.rate === '12.5');
    assert.match(await page.locator('.hand-camera-current output').textContent(), /12.5 FPS/);
    await frameRate.selectOption('auto');
    await page.getByRole('button', {name:'Apply Webcam Settings'}).click();
    assert.equal(await page.getByLabel('Gesture Mode').count(), 0);
    await page.locator('#btn-close-settings').click();
    await page.evaluate(() => { window.failGPUFrame = true; });
    await page.waitForFunction(() => document.querySelector('.hand-preview').dataset.delegate === 'CPU');
    assert.deepEqual(await page.evaluate(() => testDelegates), ['GPU', 'CPU', 'GPU', 'GPU', 'CPU']);
    assert.equal(await page.evaluate(() => testModelRequests), 1);
    await pinchControl(page.locator('#collections .nav-card[data-gallery="food"]'));
    await page.waitForFunction(() => document.querySelector('#iframe-container.active #exhibit-iframe')?.contentWindow?.galleryApp?.images?.length);
    await page.evaluate(() => { window.testHand = null; });
    const album = page.frameLocator('#exhibit-iframe');
    const controls = album.getByRole('button', { name: 'Hand Controls', exact: true, includeHidden: true }).first();
    assert.equal(await controls.getAttribute('aria-pressed'), 'true');
    assert.equal(await album.locator('.hand-preview').count(), 0);
    await aimAt(album.locator('#gallery-2d .thumb').first());
    const firstPhoto = album.locator('#full-image-container .input-overlay');
    await firstPhoto.waitFor();
    const viewer = await firstPhoto.boundingBox();
    const cx = viewer.x + viewer.width / 2, cy = viewer.y + viewer.height / 2;
    const photoIndex = () => page.evaluate(() => document.querySelector('#exhibit-iframe').contentWindow.galleryApp.currentIndex);
    const before = await photoIndex();
    async function sweep(x, y, direction) {
        await point(x, y, false);
        await page.evaluate(({ x, y, direction }) => {
            window.testHand = { x: 0.5, cursor: { x, y }, sweep: direction };
        }, { x, y, direction });
        await page.waitForFunction(() => performance.now() - window.testHand.started > 1160);
    }
    await sweep(cx, cy, 1);
    assert.equal(await photoIndex(), before + 1);
    await sweep(cx, cy, -1);
    assert.equal(await photoIndex(), before);
    const photoContainer = album.locator('#full-image-container');
    const selectedIndex = await page.evaluate(() => document.querySelector('#exhibit-iframe').contentWindow.galleryApp.currentIndex);
    await point(cx, cy, false);
    await selectTool('Zoom');
    await handPose(cx, cy, 0);
    assert.equal(await photoContainer.evaluate(el => el.isZoomed()), false);
    await photoContainer.evaluate(el => {
        window.photoZoomSteps = [];
        el.addEventListener('portfolio-hand-transform', e => window.photoZoomSteps.push(e.detail.scale));
    });
    async function expectPhotoScale(scale) {
        await page.waitForFunction(target => {
            const doc = document.querySelector('#exhibit-iframe').contentDocument;
            const photo = doc.querySelector('#full-image-container img');
            return Math.abs(new DOMMatrix(getComputedStyle(photo).transform).a - target) < 1e-6;
        }, scale);
        assert.equal(await photoContainer.evaluate(el => el.isZoomed()), scale > 1);
    }
    // Resting finger movement while aiming must not capture the photo for zoom.
    await handPose(cx, cy, 0.08);
    await expectPhotoScale(1);
    assert.deepEqual(await photoContainer.evaluate(() => window.photoZoomSteps), []);
    // Intermediate positions and a mid-gesture reversal follow the same straight line.
    for (const curl of [0.25, 0.75, 0.5, 1]) {
        await handPose(cx, cy, curl);
        await expectPhotoScale(1 + 4 * curl);
    }
    const steps = await photoContainer.evaluate(() => window.photoZoomSteps);
    assert.ok(steps.every(step => step <= 1.12 + 1e-6 && step >= 1 / 1.12 - 1e-6));
    await selectTool('Point');
    await point(cx, cy, false);
    await point(cx, cy, true);
    await point(cx - 65, cy, true);
    await point(cx - 65, cy, false);
    await sweep(cx, cy, 1);
    assert.equal(await photoIndex(), selectedIndex);
    await point(cx + 12, cy, false);
    await selectTool('Zoom');
    await handPose(cx + 12, cy, 1);
    await handPose(cx + 12, cy, 0);
    await expectPhotoScale(1);
    await selectTool('Point');
    await point(cx + 12, cy, false);
    assert.equal(await page.evaluate(() => document.querySelector('#exhibit-iframe').contentWindow.galleryApp.currentIndex), selectedIndex);
    await pinchControl(launcher);
    await page.getByRole('button', { name: 'Stop Camera', exact: true }).click();
    assert.equal(await page.evaluate(() => testStreams[0].getVideoTracks()[0].readyState), 'ended');
    // Reloading the opt-in URL starts a fresh camera session.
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
    assert.equal(await tracking.isChecked(), false);
    await tracking.check();
    await page.waitForFunction(() => document.getElementById('hand-tracking-status').textContent === 'Show Your Hand · CPU');
    await tracking.uncheck();
    assert.equal(await page.evaluate(() => testStreams.at(-1).getVideoTracks()[0].readyState), 'ended');
    assert.equal(await page.locator('#hand-tracking-status').textContent(), 'Off');
    await page.goto(base + '/index.html?mode=2d', { waitUntil: 'domcontentloaded' });
    await expectTrackingOff();
    await launcher.click();
    await page.waitForFunction(() => window.portfolioHandControls.ready);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expectTrackingOff();
    await page.setViewportSize({ width: 390, height: 640 });
    await page.goto(base + '/index.html?mode=2d&hands=1', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.portfolioHandControls?.metrics);
    await point(180, 550, false);
    await point(180, 550, true);
    await point(180, 280, true);
    await page.waitForFunction(() => document.getElementById('mode-2d').scrollTop > 80);
    await point(180, 280, false);

    await page.goto(base + '/index.html?mode=3d&hands=1', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.portfolioHandControls?.metrics && controls?.enabled);
    assert.equal(await page.locator('#mode-3d canvas').getAttribute('aria-label'), 'Interactive Camera');
    await page.evaluate(() => {
        controls.autoRotate = false;
        controls.addEventListener('start', () => { window.orbitStarted = true; });
        controls.addEventListener('change', () => { if (window.orbitStarted) window.orbitMoved = true; });
    });
    await point(160, 460, false);
    await point(160, 460, true);
    await point(260, 490, true);
    await page.waitForFunction(() => window.orbitMoved);
    await page.evaluate(() => document.querySelector('#mode-3d canvas').addEventListener('pointermove', e => {
        if (e.buttons === 1 && e.clientX > innerWidth + 10) window.dragBeyondEdge = true;
    }));
    await point(440, 490, true);
    await page.waitForFunction(() => window.dragBeyondEdge);
    await point(385, 490, false);
    async function pair(x, y, span, pinch, reverse = false) {
        await page.evaluate(({ x, y, span, pinch, reverse }) => {
            const hands = [x - span / 2, x + span / 2].map(px => ({ x: 0.5, pinch,
                tip: { x: 0.76 - px * 0.52 / innerWidth, y: 0.2 + y * 0.6 / innerHeight } }));
            window.testHand = reverse ? hands.reverse() : hands;
        }, { x, y, span, pinch, reverse });
        await page.waitForFunction(pinch => window.detectedTestHand === window.testHand && window.handFrameCount >= 2 &&
            window.portfolioHandControls.status.startsWith('Two Hands Detected') && Boolean(document.querySelector('.hand-cursor.two-hands.pinched')) === pinch, pinch);
    }
    const distance = () => page.evaluate(() => camera.position.distanceTo(controls.target));
    const beforeZoom = await distance();
    const initialTarget = await page.evaluate(() => controls.target.toArray());
    await selectTool('Zoom');
    await point(180, 420, false);
    await handPose(180, 420, 0);
    assert.ok(Math.abs(await distance() - beforeZoom) < 1e-7);
    await handPose(180, 420, 1);
    await page.waitForFunction(d => Math.abs(camera.position.distanceTo(controls.target) - Math.max(controls.minDistance, d / 5)) < 1e-7, beforeZoom);
    const zoomedIn = await distance();
    assert.ok(zoomedIn < beforeZoom * 0.85);
    await handPose(180, 420, 1);
    assert.ok(Math.abs(await distance() - zoomedIn) < 1e-7);
    assert.deepEqual(await page.evaluate(() => controls.target.toArray()), initialTarget);
    await handPose(180, 420, 0);
    await page.waitForFunction(d => Math.abs(camera.position.distanceTo(controls.target) - d) < 1e-7, beforeZoom);
    await selectTool('Pan');
    await point(180, 420, false);
    await point(180, 420, false, true);
    await point(202, 390, false, true);
    assert.notDeepEqual(await page.evaluate(() => controls.target.toArray()), initialTarget);
    assert.match(await page.evaluate(() => portfolioHandControls.status), /· Pan ·/);
    await point(202, 390, false);
    await selectTool('Point');
    await point(202, 390, false);
    await point(202, 390, true);
    await point(245, 390, true);
    await page.waitForFunction(() => portfolioHandControls.status.includes('· Rotate ·'));
    await point(245, 390, false);
    await selectTool('Pan');
    await point(245, 390, false);
    await point(245, 390, false, true);
    await page.waitForFunction(() => portfolioHandControls.status.includes('· Pan ·'));
    await point(245, 390, false);
    await page.waitForFunction(() => portfolioHandControls.status.includes('· Cursor ·'));
    assert.equal(await page.evaluate(() => cameraInspection), null);

    await selectTool('Point');
    await pair(180, 330, 90, false);
    await pair(180, 330, 90, true);
    const beforePair = await distance();
    const pairTarget = await page.evaluate(() => controls.target.toArray());
    await pair(210, 335, 65, true, true);
    await page.waitForFunction(d => camera.position.distanceTo(controls.target) > d * 1.1, beforePair);
    assert.notDeepEqual(await page.evaluate(() => controls.target.toArray()), pairTarget);
    await pair(210, 335, 65, false);
    assert.equal(await page.evaluate(() => testHandLimit), 2);

    await page.evaluate(() => { window.testHand = null; window.handleNav('portfolios/astronomy/index.html', true, true); });
    const galleryMenu = album.locator('#controls-toggle');
    await galleryMenu.waitFor();
    // Wait until the sliding frame is in place and the gallery has uncovered its menu.
    await page.waitForFunction(() => {
        const frame = document.querySelector('#exhibit-iframe');
        const menu = frame.contentDocument?.getElementById('controls-toggle');
        if (!menu || Math.abs(frame.getBoundingClientRect().top) > 0.5) return false;
        const rect = menu.getBoundingClientRect();
        return menu.contains(frame.contentDocument.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
    });
    const menuBox = await galleryMenu.boundingBox();
    const mx = menuBox.x + menuBox.width / 2, my = menuBox.y + menuBox.height / 2;
    await point(mx, my, false);
    await point(mx, my, true);
    await point(mx, my, false);
    await album.locator('#toggleSettings').click();
    await album.getByRole('button', { name: 'Controls', exact: true }).click();
    await verifySettingsPreview(album);
    await pinchControl(album.getByLabel('Tracking Engine'));
    await pinchControl(album.getByRole('button', { name: 'CPU', exact: true }));
    await page.waitForFunction(() => document.querySelector('.hand-preview').dataset.delegate === 'CPU');
    assert.equal(await page.evaluate(() => testStreams.length), 1);
    assert.equal(await album.getByLabel('Gesture Mode').count(), 0);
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
    await pair(px + 20, py, 150, true, true);
    await expectPhotoScale(2);
    await pair(px, py, 75, true);
    await expectPhotoScale(1);
    await pair(px, py, 75, false);
    await page.evaluate(() => { window.testHand = null; window.handleNav('about.html', true, true); });
    const toggle = album.locator('#about-3d-toggle');
    await toggle.waitFor();
    assert.equal(await toggle.getAttribute('aria-pressed'), 'false');
    await toggle.click();
    const picker = album.locator('#about-section-picker');
    await album.locator('#about-hand-hint').waitFor();
    assert.equal(await album.locator('.hand-launcher').count(), 0);
    async function aboutSwipe(host, dx, dy) {
        const card = host.locator('#about-page.about-3d > .about-plane:not([inert])');
        // Start on card content, clear of its links, selector and gear render.
        const start = await card.evaluate(el => {
            const rect = el.getBoundingClientRect();
            const frame = window.frameElement?.getBoundingClientRect();
            for (const y of [0.5, 0.3, 0.7]) {
                for (const x of [0.5, 0.25, 0.75]) {
                    const cx = rect.left + rect.width * x, cy = rect.top + rect.height * y;
                    const hit = document.elementFromPoint(cx, cy);
                    if (el.contains(hit) && !hit.closest('button,a,input,select,#gear-preview')) {
                        return { x: cx + (frame?.left || 0), y: cy + (frame?.top || 0) };
                    }
                }
            }
            throw Error('No unobstructed About card content');
        });
        if (dx) {
            await sweep(start.x, start.y, -Math.sign(dx));
            return;
        }
        await point(start.x, start.y, false);
        await point(start.x, start.y, true);
        await point(start.x + dx, start.y + dy, true);
        await point(start.x + dx, start.y + dy, false);
    }
    await aboutSwipe(album, -65, 2);
    assert.equal(await picker.inputValue(), '1');
    await aboutSwipe(album, 0, -75);
    assert.ok(await album.locator('.about-plane:not([inert])').evaluate(el => el.scrollTop > 0));
    assert.equal(await picker.inputValue(), '1');
    await aboutSwipe(album, 65, 0);
    assert.equal(await picker.inputValue(), '0');
    // Direct About URLs can opt into tracking on mobile.
    await page.goto(base + '/about.html?mode=3d&hands=1', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.portfolioHandControls?.metrics);
    assert.equal(await page.locator('#about-3d-toggle').getAttribute('aria-pressed'), 'false');
    await page.locator('#about-3d-toggle').click();
    await aboutSwipe(page, -65, 0);
    assert.equal(await page.locator('#about-section-picker').inputValue(), '1');
    assert.equal(await page.evaluate(() => testStreams.length), 1);
    await pinchControl(page.locator('#about-next'));
    await pinchControl(page.locator('#about-next'));
    const gear = page.locator('#gear-preview canvas');
    await gear.scrollIntoViewIfNeeded();
    const gearBox = await gear.boundingBox();
    const gx = gearBox.x + gearBox.width / 2, gy = gearBox.y + gearBox.height / 2;
    await point(gx, gy, false);
    await point(gx, gy, true);
    const gearBefore = await gear.screenshot({ style: '.hand-cursor { visibility: hidden }' });
    await point(gx + 40, gy - 18, true);
    await point(gx + 40, gy - 18, false);
    await point(gx, gy, false);
    assert.equal(gearBefore.equals(await gear.screenshot({ style: '.hand-cursor { visibility: hidden }' })), false);
    assert.equal(await page.locator('#about-section-picker').inputValue(), '3');
    console.log('About section swipes work embedded and standalone. Vertical drags scroll the current card.');
    await page.evaluate(() => { window.testHand = null; });
    await page.locator('.hand-launcher').click();
    await page.getByRole('button', { name: 'Calibrate Hand Controls' }).click();
    const calibration = page.getByRole('dialog', { name: 'Calibrate Hand Controls' });
    await calibration.waitFor();
    const size = page.viewportSize();
    const restingX = size.width * 0.36, restingY = size.height * 0.62;
    await pinchSample(restingX, restingY, 0.11);
    await calibration.getByText(/2 of 2/).waitFor();
    await pinchSample(restingX, restingY + 25, 0.039);
    await calibration.waitFor({ state: 'hidden' });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.portfolioHandControls?.metrics && window.portfolioHandControls.calibrated);
    await pinchSample(restingX, restingY, 0.11);
    const calibratedCursor = page.locator('.hand-cursor');
    const centered = await calibratedCursor.evaluate(el => [parseFloat(el.style.left), parseFloat(el.style.top)]);
    assert.ok(Math.hypot(centered[0] - size.width / 2, centered[1] - size.height / 2) < 3);
    await pinchSample(restingX, restingY, 0.039);
    assert.equal(await calibratedCursor.evaluate(el => el.classList.contains('pinched')), true);
    await page.evaluate(() => { window.testHand = null; });
    await page.locator('.hand-launcher').click();
    await page.getByRole('button', { name: 'Recalibrate Hand Controls' }).click();
    await calibration.getByRole('button', { name: 'Cancel' }).click();
    assert.equal(await page.evaluate(() => window.portfolioHandControls.calibrated), true);
    await page.locator('.hand-preview').getByRole('button', { name: 'Recenter Cursor' }).click();
    await page.waitForFunction(() => portfolioHandControls.status.startsWith('Show One Hand To Recenter'));
    const offsetX = restingX + 60;
    await pinchSample(offsetX, restingY, 0.11);
    await page.waitForFunction(() => !portfolioHandControls.recentering && document.querySelector('.hand-cursor'));
    const afterReset = await calibratedCursor.evaluate(el => [parseFloat(el.style.left), parseFloat(el.style.top)]);
    assert.ok(Math.hypot(afterReset[0] - size.width / 2, afterReset[1] - size.height / 2) < 3);
    await pinchSample(offsetX + 40, restingY, 0.11);
    await page.waitForFunction(() => parseFloat(document.querySelector('.hand-cursor').style.left) > innerWidth / 2 + 30);
    assert.equal(await page.evaluate(() => portfolioHandControls.calibrated && testStreams.length === 1), true);
    await page.evaluate(() => { window.testHand = null; });
    await page.getByRole('button', { name: 'Recalibrate Hand Controls' }).click();
    // A smaller comfortable opening and a light pinch should also calibrate.
    await pinchSample(restingX, restingY, 0.04);
    await calibration.getByText(/2 of 2/).waitFor();
    await pinchSample(restingX, restingY, 0.024);
    await calibration.waitFor({ state: 'hidden' });
    await pinchSample(restingX, restingY, 0.04);
    await pinchSample(restingX, restingY, 0.029);
    assert.equal(await calibratedCursor.evaluate(el => el.classList.contains('pinched')), true);
    await page.evaluate(() => { window.testHand = null; });
    await page.getByRole('button', { name: 'Recalibrate Hand Controls' }).click();
    await calibration.getByRole('button', { name: 'Use Default Calibration' }).click();
    assert.equal(await page.evaluate(() => window.portfolioHandControls.calibrated), false);
    for (const path of ['contact.html','linktree.html','license.html','portfolios/food/license.html','portfolios/food/immersive.html']) {
        await page.goto(base + '/' + path + '?hands=1', { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => window.portfolioHandControls?.ready);
        assert.equal(await page.evaluate(() => testStreams.length), 1);
        if (path === 'linktree.html') {
            const logo = page.getByRole('link', { name: 'TheDoShoots Home' });
            await logo.scrollIntoViewIfNeeded();
            const rect = await logo.boundingBox();
            await point(rect.x + rect.width / 2, rect.y + rect.height / 2, false);
            assert.equal(await page.locator('.hand-tooltip').innerText(), await logo.getAttribute('title'));
        }
        if (path === 'contact.html') {
            const prints = page.locator('[data-inquiry="prints"]');
            // Aim at the live control after scrolling past the embedded form.
            await aimAt(prints);
            await page.waitForFunction(() => document.querySelector('[data-inquiry="prints"]').ariaPressed === 'true');
            assert.equal(await prints.getAttribute('aria-pressed'), 'true');
        }
        await pinchControl(page.locator('.hand-launcher'));
        await pinchControl(page.locator('.hand-preview [data-tutorial]'));
        await guide.waitFor();
        await pinchControl(guide.getByRole('button', { name: 'Close' }));
    }
    await page.goto(base + '/linktree.html?hands=1');
    await page.waitForFunction(() => window.portfolioHandControls?.ready);
    await aimAt(page.getByRole('link', { name: 'TheDoShoots Home' }));
    await page.waitForURL('**/index.html?hands=1');
    await page.waitForFunction(() => window.portfolioHandControls?.ready);
    await page.goto(base + '/index.html?mode=3d&hands=1');
    await page.waitForFunction(() => window.portfolioHandControls?.ready && controls?.enabled);
    // The tool strip must be usable entirely by hand, including consecutive
    // selections without pausing or pulling away between adjacent buttons.
    for (const name of ['Pan', 'Zoom', 'Point']) {
        const button = page.locator('.hand-tools').getByRole('button', { name, exact: true });
        const rect = await button.boundingBox();
        await point(rect.x + rect.width / 2, rect.y + rect.height / 2, false);
        await page.waitForFunction(name => document.querySelector('.hand-tools [aria-pressed="true"]')?.title === name, name);
    }
    const dial = await page.evaluate(() => {
        TWEEN.removeAll();
        state.rendering.cameraMotion = false;
        controls.autoRotate = controls.enableDamping = false;
        controls.target.set(0, 0, 0); camera.position.set(0, 0, -44);
        controls.update(); renderer.render(scene, camera);
        const p = cameraControls.get('viewfinder').meshes.at(-1).getWorldPosition(new THREE.Vector3()).project(camera);
        return { x: (p.x + 1) * innerWidth / 2, y: (1 - p.y) * innerHeight / 2 };
    });
    await point(dial.x, dial.y, false);
    await page.waitForFunction(() => document.querySelector('.hand-tooltip').textContent === 'Viewfinder · Random Photo');
    await point(dial.x, dial.y, true);
    await page.waitForTimeout(900); // Longer than the scene's 700 ms mouse-tap limit.
    await point(dial.x, dial.y, false);
    await page.waitForFunction(() => cameraInspection === 'viewfinder');
    await page.evaluate(() => { window.testHand = null; });
    await page.waitForFunction(() => portfolioHandControls.status.startsWith('Show Your Hand'));
    await page.waitForTimeout(500);
    assert.equal(await page.evaluate(() => portfolioHandControls.active), true);
    await point(160, 350, false);
    await page.evaluate(() => { window.testHand = null; });
    await page.waitForFunction(() => !portfolioHandControls.active, null, { timeout: 3500 });
    assert.equal(await page.evaluate(() => testStreams.at(-1).getVideoTracks()[0].readyState), 'ended');
    assert.equal(await page.locator('.hand-cursor').count(), 0);
    console.log('Explicit tools separate pan, rotation and zoom. Three seconds without a hand releases the webcam.');
    console.log('Pointing selects menus, options and embedded photos. A held pinch operates the camera viewfinder.');
    console.log('Personal aim and pinch calibration survives reload and an isolated landmark spike is rejected.');
    console.log('A hover survives pinch jitter, a lost hand cancels the click, and a captured drag continues past the screen edge.');
    console.log('One-hand and two-hand gestures navigate the scene and album photos without changing modes.');
    console.log('Hand pointing opens controls, scrolls the page and rotates the 3D scene. Album Settings controls the same camera.');
    console.log('GPU is tried first and CPU takes over after GPU startup or frame-processing failure.');
    console.log('Plain URLs leave the webcam off. The hands=1 URL and manual controls start tracking.');
} finally {
    await browser.close();
}
