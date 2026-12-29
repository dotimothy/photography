// Run against a local preview. All submissions are intercepted in the browser. No requests reach Google.
import assert from 'node:assert/strict';
import { chromium } from '../.cache/browser/node_modules/playwright/index.mjs';

const base = process.env.SITE_URL || 'http://localhost:8001';
const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
});
const contractIds = [
    '1LGmN7H-jZTInW7QOCgTypZ5im17jye10jpAbCg_da2A',
    '1-81wQEvofD2ZUQ_bV9A1lujxkm6-DVfar2kAfyuy-58',
    '11iMRTJgf_t0kPxqiCFvtWrf9dqu3p4J5TSOj3OOlJUc',
    '1J1mbuP0FNzcPKCdXW0Bsxqg-6Hkp0inl7QvQDAeOz30',
    '1ydn3gjJqEFWWd5tUwQyuqms4iuzFtWTN9QH4dQGGTfc',
    '1UYZenc59A1LvA3m8OKhI8fS5F4FwOgfx-6NI5TNznmg',
    '1194yKRJV5hCoXJ07kg0M1Ht6gGfGvd1fQ4o1HyXnCE0',
];
const paths = [
    ['Photoshoot (San Jose, CA)', [1273134022, 1426644540, 1757351339, 2103609511, 2128400880, 1093411399, 465858987]],
    ['Photo Editing', [356648441, 585221672, 1673994101, 1828245316, 1744879474]],
    ['Website Design', [1595699733, 897213255, 1678801728, 1639249358, 1698204270]],
    ['Advice', [1942060109, 1540611486, 1891019605]],
    ['__other_option__', [1129953889]],
];
const answers = new Map([
    [1273134022, 'Portraits'], [2128400880, 'San Jose'],
    [356648441, 'Color correction'], [585221672, '12'],
    [1595699733, 'Portfolio'], [1678801728, 'Gallery & booking'],
    [1891019605, 'How can I photograph the night sky?'],
]);
const dates = [1757351339, 2103609511, 1828245316, 1639249358];
const name = id => 'entry.' + id;
const respondent = 'https://docs.google.com/forms/d/e/1FAIpQLScDb_rED6Yhch5NyzGZmKO_rNjGK6y7ZpfOf2-mS-5jS5yRuA/viewform';
try {
    for (const [width, height] of [[1280, 840], [1024, 768], [844, 390], [768, 1024], [375, 812], [320, 568]]) {
        const page = await browser.newPage({ viewport: { width, height }, hasTouch: width < 900, isMobile: width < 900, reducedMotion: 'reduce', serviceWorkers: 'block' });
        page.setDefaultTimeout(5000);
        const unexpected = [];
        let widgetLoads = 0;
        const previews = [];
        const endpoint = 'https://inquiry.invalid/exec';
        const posts = [];
        const direct = [];
        let receipt = 'invalid';
        await page.context().route('**/*', route => {
            const request = route.request();
            const url = new URL(request.url());
            if (url.href === respondent.replace('/viewform', '/formResponse') && request.method() === 'POST') {
                direct.push(new URLSearchParams(request.postData()));
                return route.fulfill({ status: 200, body: 'opaque' });
            }
            if (url.href === endpoint && request.method() === 'POST') {
                const body = new URLSearchParams(request.postData());
                posts.push(body);
                const requestId = body.get('requestId');
                return route.fulfill({
                    headers: { 'access-control-allow-origin': '*' },
                    json: { requestId: receipt === 'mismatch' ? 'wrong' : requestId, ok: receipt !== 'invalid', error: receipt },
                });
            }
            if (request.method() === 'HEAD' && contractIds.some(id => url.href === 'https://docs.google.com/document/d/' + id + '/preview')) {
                return route.fulfill({ status: 200 });
            }
            if (request.method() !== 'GET' || url.pathname.includes('/formResponse')) {
                unexpected.push(url.pathname);
                return route.abort();
            }
            if (url.href.startsWith('https://docs.google.com/document/')) {
                previews.push(url.href);
                return route.fulfill({ contentType: 'text/html', body: '<p>Read-only template</p>' });
            }
            if (url.href === 'https://assets.calendly.com/assets/external/widget.js') {
                widgetLoads++;
                return route.fulfill({ contentType: 'application/javascript', body: `
                    const widget = document.querySelector('.calendly-inline-widget');
                    widget.append(document.createElement('iframe'));
                ` });
            }
            if (url.origin + url.pathname === respondent) {
                unexpected.push(url.pathname);
                return route.abort();
            }
            return url.origin === new URL(base).origin ? route.continue() : route.abort();
        });
        await page.goto(base + '/contact.html');
        const input = id => page.locator('[name="' + name(id) + '"]');
        const form = page.locator('#contact-form');
        const submit = form.locator('button[type="submit"]');
        const review = page.locator('#inquiry-review');
        const reviewToggle = review.locator('summary');
        const submitted = page.locator('#submission-preview');
        assert.ok(await submitted.isHidden());
        await form.evaluate((el, url) => { el.dataset.submitUrl = url; }, endpoint);
        async function captureSubmission() {
            assert.ok(await review.isVisible());
            assert.equal(await review.locator('iframe').count(), 0);
            const previous = posts.length;
            await submit.click();
            await page.waitForFunction(() => document.querySelector('#send-status').textContent && !document.querySelector('#send-inquiry').disabled);
            assert.equal(posts.length, previous + 1);
            assert.match(posts.at(-1).get('requestId'), /^[0-9a-f]{32}$/);
            return posts.at(-1);
        }
        async function checkLayout() {
            const problems = await page.evaluate(() => {
                const issues = [];
                const viewport = document.documentElement.clientWidth;
                if (document.documentElement.scrollWidth > viewport || viewport > window.innerWidth) issues.push('page overflow');
                const rects = [];
                for (const el of document.querySelectorAll('button, a, input, select, textarea, summary')) {
                    if (!el.checkVisibility({ contentVisibilityAuto: true })) continue;
                    const rect = el.getBoundingClientRect();
                    const label = el.name || el.id || el.className || el.tagName;
                    if (rect.left < -1 || rect.right > viewport + 1) issues.push(label + ' outside viewport');
                    if (rect.height < 44 || rect.width < 44) issues.push(label + ' too small');
                    if (el.matches('input, select, textarea') && parseFloat(getComputedStyle(el).fontSize) < 16) issues.push(label + ' small font');
                    for (const [other, box] of rects) {
                        if (rect.left < box.right - 1 && rect.right > box.left + 1 &&
                            rect.top < box.bottom - 1 && rect.bottom > box.top + 1) issues.push(label + ' overlaps ' + other);
                    }
                    rects.push([label, rect]);
                }
                return issues;
            });
            assert.deepEqual(problems, [], width + 'px ' + problems.join(', '));
        }
        await checkLayout();
        const samples = form.locator('.agreement-samples');
        const sampleButtons = samples.locator('[data-sample]:visible');
        const dropdown = samples.locator('summary');
        const preview = page.locator('#sample-preview');
        const closePreview = preview.getByRole('button', { name: 'Close Preview' });
        assert.ok(await samples.isVisible());
        assert.equal(await samples.getAttribute('open'), null);
        assert.deepEqual(await form.locator('.inquiry-options summary').allTextContents(), [
            'Additional Information (Optional)', 'Contracts', 'Review Answers',
        ]);
        await dropdown.click();
        assert.equal(await sampleButtons.count(), contractIds.length);
        assert.equal(await preview.locator('iframe').count(), 0);
        assert.deepEqual(previews, []);
        const titles = new Set();
        for (const [i, id] of contractIds.entries()) {
            const url = 'https://docs.google.com/document/d/' + id;
            const trigger = sampleButtons.nth(i);
            const title = await trigger.locator('span').last().textContent();
            const link = samples.locator('li a').nth(i);
            assert.equal(await link.textContent(), 'Open Full Document');
            assert.equal(await link.getAttribute('href'), url + '/edit');
            assert.equal(await link.getAttribute('target'), '_blank');
            assert.equal(await trigger.getAttribute('title'), await trigger.getAttribute('aria-label'));
            await trigger.click();
            const frame = preview.locator('iframe');
            await frame.contentFrame().getByText('Read-only template').waitFor();
            assert.equal(await frame.getAttribute('src'), url + '/preview');
            assert.equal(await frame.getAttribute('loading'), 'lazy');
            const frameTitle = await frame.getAttribute('title');
            assert.ok(frameTitle.includes(title));
            titles.add(frameTitle);
            assert.equal(previews.length, i + 1);
            assert.equal(previews[i], url + '/preview');
            assert.ok(await preview.evaluate(el => el.matches(':modal')));
            const box = await preview.boundingBox();
            assert.ok(Math.abs(box.x + box.width / 2 - width / 2) < 1);
            assert.ok(Math.abs(box.y + box.height / 2 - height / 2) < 1);
            assert.ok(await preview.evaluate(el => el.scrollWidth <= el.clientWidth));
            const full = preview.getByRole('link', {name: 'Open Full Document'});
            assert.equal(await full.getAttribute('href'), url + '/edit');
            assert.ok(await full.isVisible());
            if (i === 0) {
                await frame.dispatchEvent('error');
                assert.equal(await frame.count(), 0);
                assert.ok(await full.isVisible());
                assert.match(await preview.innerText(), /Preview unavailable/);
            }
            if (i === 1) await page.keyboard.press('Escape');
            else await closePreview.click();
            await preview.waitFor({ state: 'hidden' });
            await frame.waitFor({ state: 'detached' });
            assert.ok(await trigger.evaluate(el => el === document.activeElement));
        }
        assert.equal(titles.size, 7);
        assert.equal(posts.length + direct.length, 0);
        if (width === 1280 || width === 375) {
            await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
            const copy = page.getByRole('button', { name: 'Copy Address' });
            const status = page.locator('#contact-status');
            for (const mode of ['normal', 'missing', 'denied', 'blocked']) {
                await page.evaluate(async mode => {
                    // Start with a rich clipboard so appending or leaving stale formats fails.
                    await navigator.clipboard.write([new ClipboardItem({
                        'text/plain': new Blob(['unchanged'], { type: 'text/plain' }),
                        'text/html': new Blob(['<b>unchanged</b>'], { type: 'text/html' }),
                    })]);
                    if (mode !== 'normal') Object.defineProperty(navigator, 'clipboard', {
                        configurable: true,
                        value: mode === 'missing' ? undefined : { writeText: () => Promise.reject(new Error('denied')) },
                    });
                    if (mode === 'blocked') document.execCommand = () => false;
                }, mode);
                await copy.click();
                await page.waitForFunction(() => document.getElementById('contact-status').textContent);
                const clipboard = await page.evaluate(() => {
                    delete navigator.clipboard;
                    delete document.execCommand;
                    return navigator.clipboard.readText();
                });
                if (mode === 'blocked') {
                    assert.equal(clipboard, 'unchanged');
                    assert.match(await status.innerText(), /Address Selected/);
                    assert.equal(await page.evaluate(() => getSelection().toString()), 'contact@thedoshoots.me');
                } else {
                    assert.equal(clipboard, 'contact@thedoshoots.me');
                    assert.deepEqual(await page.evaluate(async () =>
                        (await navigator.clipboard.read()).map(item => item.types)), [['text/plain']]);
                    assert.equal(await status.innerText(), 'Address Copied');
                }
            }
        }
        const first = await input(2005620554).boundingBox();
        const second = await input(1045781291).boundingBox();
        if (width < 500) assert.ok(second.y >= first.y + first.height);
        else assert.ok(second.x >= first.x + first.width);
        const valid = () => form.evaluate(el => el.checkValidity());
        assert.equal(await valid(), false);
        await input(2005620554).fill('Example');
        await input(1045781291).fill('invalid');
        assert.equal(await input(1045781291).evaluate(el => el.validity.typeMismatch), true);
        await input(1045781291).fill('name@example.com');
        assert.equal(await valid(), false);
        const progress = page.locator('#required-count');
        await input(265513338).selectOption(paths[0][0]);
        const matches = samples.locator('.session-match [data-sample]');
        assert.equal(await matches.count(), 0);
        assert.equal(await form.locator('a[href$=".pdf"]').count(), 0);
        for (const [session, expected] of [
            ['Portraits', ['portrait']], ['Graduation', ['portrait']],
            ['Couples', ['portrait']], ['Family', ['portrait']],
            ['Events', ['event']], ['Automotive', ['portrait', 'commercial']],
            ['Professional Headshots', ['portrait', 'commercial']],
            ['Other', ['portrait', 'event', 'commercial']],
        ]) {
            await input(1273134022).selectOption(session);
            assert.equal(await progress.textContent(), '4 of 5');
            assert.equal(await sampleButtons.count(), 7);
            assert.deepEqual(await matches.evaluateAll(list => list.map(b => b.dataset.sample)), expected);
            assert.equal(await input(1045781291).inputValue(), 'name@example.com');
            await checkLayout();
        }
        await input(265513338).selectOption('Advice');
        assert.equal(await matches.count(), 0);
        await input(265513338).selectOption(paths[0][0]);
        assert.equal(await matches.count(), 3);
        await input(1273134022).selectOption('');
        assert.equal(await matches.count(), 0);
        await input(1273134022).selectOption('Events');
        await input(265513338).selectOption('');
        assert.equal(await matches.count(), 0);
        await input(265513338).selectOption(paths[0][0]);
        assert.equal(await matches.count(), 1);
        await input(1273134022).selectOption('');
        await dropdown.click();
        for (const [kind, ids] of paths.slice(0, 4)) {
            await input(265513338).selectOption(kind);
            const required = ids.filter(id => answers.has(id));
            const total = 3 + required.length;
            assert.equal(await progress.textContent(), '3 of ' + total);
            assert.equal(await valid(), false);
            for (const id of required) {
                if (id === 1273134022) await input(id).selectOption(answers.get(id));
                else await input(id).fill(answers.get(id));
            }
            // Omit each answer in turn, leaving all other required answers valid.
            for (const id of required) {
                if (id === 1273134022) await input(id).selectOption('');
                else await input(id).fill('   ');
                assert.equal(await valid(), false);
                await submit.click();
                assert.equal(await review.getAttribute('open'), null);
                assert.equal(await progress.textContent(), (total - 1) + ' of ' + total);
                if (id === 1273134022) await input(id).selectOption(answers.get(id));
                else await input(id).fill(answers.get(id));
            }
            assert.equal(await valid(), true);
            assert.equal(await progress.textContent(), total + ' of ' + total);
            assert.equal(posts.length, paths.findIndex(([value]) => value === kind));
            const minimal = await captureSubmission();
            const expected = new Map([
                [name(2005620554), 'Example'], [name(1045781291), 'name@example.com'],
                [name(265513338), kind], ...required.map(id => [name(id), answers.get(id)]),
            ]);
            const entries = [...minimal].filter(([key]) => key.startsWith('entry.'));
            assert.deepEqual(entries.sort(), [...expected].sort());
        }
        await input(1166974658).fill('123');
        await page.locator('.inquiry-extras summary').click();
        await input(839337160).fill('Message');
        await input(573780246).fill('https://example.com/?a=b&c=d');
        await input(1745300604).selectOption('Text');
        await input(445296389).selectOption('__other_option__');
        await page.locator('#other-referral input').fill('Conference');
        for (const [kind, ids] of paths) {
            await input(265513338).selectOption(kind);
            assert.ok(await samples.isVisible());
            const isOther = kind === '__other_option__';
            assert.equal(await input(1129953889).isDisabled(), !isOther);
            assert.equal(await page.locator('#help-prompt').textContent(),
                isOther || kind === 'Advice' ? 'Additional Notes' : 'How Can I Help You?');
            if (isOther) {
                assert.equal(await progress.textContent(), '3 of 5');
                assert.equal(await valid(), false);
                await page.locator('#other-inquiry input').fill('Prints');
                await input(1129953889).fill('   ');
                assert.equal(await valid(), false);
                assert.equal(await progress.textContent(), '4 of 5');
                await input(1129953889).fill('I would like a framed print.');
            }
            assert.equal(await progress.textContent(), kind === 'Advice' ? '4 of 4' : '5 of 5');
            assert.equal(await valid(), true);
            const visible = await page.locator('[data-kind]:visible [name]').evaluateAll(fields => fields.map(field => field.name));
            assert.deepEqual(visible.sort(), ids.map(name).sort());
            for (const id of ids) {
                if (id === 1129953889 || (answers.has(id) && id !== 1273134022)) continue;
                if (dates.includes(id)) await input(id).fill('2028-02-29');
                else if (id === 1273134022) await input(id).selectOption('Other');
                else if (id === 1426644540) await input(id).selectOption('Golden Hour');
                else if (id === 465858987) await input(id).selectOption('$500–$1,000');
                else await input(id).fill('Example');
            }
            await checkLayout();
            await reviewToggle.click();
            await review.locator('dd').first().waitFor();
            await checkLayout();
            const summary = await page.locator('#inquiry-summary').innerText();
            assert.ok(summary.includes(isOther ? 'Other — Prints' : kind));
            assert.ok(summary.includes('Other — Conference'));
            assert.ok(!summary.includes('__other_option__'));
            const query = await captureSubmission();
            assert.ok(await submitted.isHidden(), 'Rejected answers stay editable without a submission preview');
            await reviewToggle.click();
            assert.equal(query.get(name(265513338)), kind);
            assert.equal(query.get(name(839337160)), 'Message');
            if (kind === 'Advice') assert.equal(query.get(name(1891019605)), answers.get(1891019605));
            assert.equal(query.get(name(1129953889)), isOther ? 'I would like a framed print.' : null);
            assert.equal(query.get(name(445296389)), '__other_option__');
            assert.equal(query.get(name(445296389) + '.other_option_response'), 'Conference');
            assert.equal(query.get(name(573780246)), 'https://example.com/?a=b&c=d');
            assert.equal(query.get(name(265513338) + '.other_option_response'), isOther ? 'Prints' : null);
            for (const id of paths.flatMap(([, fields]) => fields)) assert.equal(query.has(name(id)), ids.includes(id));
            for (const id of ids.filter(id => dates.includes(id))) assert.equal(query.get(name(id)), '2028-02-29');
            if (ids.includes(1273134022)) assert.equal(query.get(name(1273134022)), 'Other');
            assert.equal(await input(839337160).inputValue(), 'Message');
        }
        // A drafted Other response must never leak into Advice or block review.
        await input(839337160).fill('');
        await input(265513338).selectOption('Advice');
        assert.equal(await page.locator('#required-count').textContent(), '4 of 4');
        const advice = await captureSubmission();
        assert.equal(advice.get(name(1891019605)), answers.get(1891019605));
        for (const key of [name(1129953889), name(839337160), name(265513338) + '.other_option_response']) {
            assert.equal(advice.has(key), false);
        }
        await input(265513338).selectOption('__other_option__');
        assert.equal(await input(1129953889).inputValue(), 'I would like a framed print.');
        const other = await captureSubmission();
        assert.equal(other.has(name(839337160)), false);
        assert.equal(other.get(name(1129953889)), 'I would like a framed print.');
        await input(265513338).selectOption(paths[0][0]);
        assert.equal(await input(1757351339).inputValue(), '2028-02-29');
        await input(445296389).selectOption('Google');
        const final = await captureSubmission();
        assert.equal(final.has(name(445296389) + '.other_option_response'), false);
        assert.equal(final.has(name(265513338) + '.other_option_response'), false);
        await page.locator('.inquiry-extras summary').click();
        assert.equal(await input(839337160).isVisible(), false);
        const book = page.locator('[data-booking]');
        const calendar = page.locator('.inquiry-panel .booking-inline');
        const back = calendar.getByRole('button', { name: 'Back To Inquiry' });
        const motion = width === 1280 || width === 375;
        if (motion) await page.emulateMedia({ reducedMotion: 'no-preference' });
        const transitions = await page.evaluateHandle(() => {
            const panels = [];
            const container = document.querySelector('.inquiry-panel');
            new MutationObserver(() => {
                for (const panel of container.querySelectorAll('.booking-inline, #contact-form')) {
                    if (!panel.hidden && panel.getAnimations().length) panels.push(panel.className);
                }
            }).observe(container, { subtree: true, attributes: true, attributeFilter: ['hidden'] });
            return panels;
        });
        assert.equal(widgetLoads, 0);
        await book.click();
        await calendar.locator('iframe').waitFor();
        assert.equal(await form.isVisible(), false);
        assert.equal(await page.locator('dialog:modal').count(), 0);
        assert.equal(await calendar.locator('select').inputValue(), 'photoshoot');
        const schedule = new URL(await calendar.locator('.calendly-inline-widget').getAttribute('data-url'));
        // Calendly includes the host photo in its event details.
        assert.equal(schedule.searchParams.has('hide_event_type_details'), false);
        assert.equal(await calendar.locator('.calendly-inline-widget').getAttribute('data-resize'), 'true');
        assert.equal(schedule.searchParams.get('a1'), 'Request type: ' + paths[0][0]);
        await calendar.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)));
        await checkLayout();
        await back.click();
        assert.deepEqual(await transitions.jsonValue(), motion ? ['booking-inline', 'contact-form'] : []);
        assert.equal(await calendar.isVisible(), false);
        assert.equal(await book.evaluate(el => document.activeElement === el), true);
        await book.click();
        await back.click();
        assert.equal(widgetLoads, 1);
        assert.equal(await input(1757351339).inputValue(), '2028-02-29');
        // Intercept Google's direct route for every branch. An opaque result is never a receipt.
        assert.equal(direct.length, 0);
        await form.evaluate(el => { el.dataset.submitUrl = ''; });
        assert.equal(await submit.innerText(), 'Submit Inquiry');
        await page.locator('.inquiry-extras summary').click();
        await input(445296389).selectOption('__other_option__');
        for (const [index, [kind, ids]] of paths.entries()) {
            await input(265513338).selectOption(kind);
            assert.ok(await submitted.isHidden(), 'Changing the inquiry clears the old preview');
            if (index === 0) await reviewToggle.click();
            await submit.click();
            await page.waitForFunction(() => document.querySelector('#send-status').textContent && !document.querySelector('#send-inquiry').disabled);
            assert.equal(direct.length, index + 1);
            const body = direct.at(-1);
            assert.equal(body.get('pageHistory'), '0,' + (index + 1) + ',6');
            const [fields] = JSON.parse(body.get('partialResponse'));
            const byId = new Map(fields.map(([, id, [value], flag]) => [id, [value, flag]]));
            assert.deepEqual(byId.get(265513338), kind === '__other_option__' ? ['Prints', 1] : [kind, 0]);
            assert.equal(body.get(name(445296389) + '.other_option_response'), 'Conference');
            for (const id of paths.flatMap(([, fields]) => fields)) assert.equal(byId.has(id), ids.includes(id));
            if (index === 0) assert.deepEqual(byId.get(1273134022), ['Other', 0]);
            for (const id of ids.filter(id => dates.includes(id))) assert.deepEqual(byId.get(id), ['2028-02-29', 0]);
            assert.match(await page.locator('#send-status').innerText(), /couldn’t be confirmed/);
            assert.ok(await submitted.isVisible());
            assert.equal(await review.getAttribute('open'), null);
            assert.equal(await page.evaluate(() => document.activeElement.id), 'send-status');
            const values = await submitted.locator('dd').allTextContents();
            assert.ok(values.includes(kind === '__other_option__' ? 'Other — Prints' : kind));
            assert.ok(values.includes('Other — Conference'));
            assert.equal(values.includes('2028-02-29'), index < 3);
            assert.equal(values.includes(answers.get(1891019605)), kind === 'Advice');
            assert.equal(values.includes('I would like a framed print.'), index === 4);
            assert.ok(!values.includes('__other_option__'));
            await checkLayout();
            assert.ok(await page.locator('#inquiry-confirmation').isHidden());
            assert.equal(await input(1045781291).inputValue(), 'name@example.com');
            assert.ok(await submit.isHidden());
            await page.getByRole('button', { name: 'Edit Inquiry' }).click();
            assert.equal(await page.evaluate(() => document.activeElement.name), name(2005620554));
            await form.evaluate(el => el.requestSubmit());
            assert.equal(direct.length, index + 1);
            assert.deepEqual(await submitted.locator('dd').allTextContents(), values);
        }
        await form.evaluate((el, url) => { el.dataset.submitUrl = url; }, endpoint);
        await reviewToggle.click();
        await input(2005620554).fill('<b>Example</b>');
        assert.ok((await review.innerText()).includes('<b>Example</b>'));
        assert.equal(await page.locator('#inquiry-summary b').count(), 0);
        await reviewToggle.click();
        receipt = 'mismatch';
        const attempt = await captureSubmission();
        assert.match(await page.locator('#send-status').innerText(), /couldn’t be confirmed/);
        const snapshot = await submitted.locator('dd').allTextContents();
        assert.ok(snapshot.includes('<b>Example</b>'));
        assert.ok(!snapshot.includes(attempt.get('requestId')));
        receipt = 'accepted';
        const before = posts.length;
        await submit.evaluate(el => { el.click(); el.click(); });
        await page.locator('#inquiry-call').waitFor();
        assert.equal(posts.length, before + 1);
        assert.equal(posts.at(-1).get('requestId'), attempt.get('requestId'));
        assert.equal(await page.locator('#confirmation-heading').textContent(), 'Inquiry Received');
        assert.equal(await input(2005620554).inputValue(), '');
        assert.ok(await page.locator('#inquiry-confirmation #submission-preview').isVisible());
        assert.deepEqual(await submitted.locator('dd').allTextContents(), snapshot);
        assert.equal(await submitted.locator('b, input, select, textarea').count(), 0);
        await checkLayout();
        assert.deepEqual(unexpected, []);
        console.log(width + 'px: sample previews, validation, draft retention, review, mocked submission and inline booking passed');
        await page.close();
    }
} finally {
    await browser.close();
}
