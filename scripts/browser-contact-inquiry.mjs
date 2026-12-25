// Run against a local preview. Intercept the respondent page, never send form data to Google.
import assert from 'node:assert/strict';
import { chromium } from '../.cache/browser/node_modules/playwright/index.mjs';

const base = process.env.SITE_URL || 'http://localhost:8001';
const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
});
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
        await page.route('**/*', route => {
            const request = route.request();
            const url = new URL(request.url());
            if (request.method() !== 'GET' || url.pathname.includes('/formResponse')) {
                unexpected.push(url.pathname);
                return route.abort();
            }
            if (url.href === 'https://assets.calendly.com/assets/external/widget.js') {
                widgetLoads++;
                return route.fulfill({ contentType: 'application/javascript', body: `
                    const widget = document.querySelector('.calendly-inline-widget');
                    widget.append(document.createElement('iframe'));
                ` });
            }
            if (url.origin + url.pathname === respondent) {
                return route.fulfill({ contentType: 'text/html', body: '<p>Review</p>' });
            }
            return url.origin === new URL(base).origin ? route.continue() : route.abort();
        });
        await page.goto(base + '/contact.html');
        const input = id => page.locator('[name="' + name(id) + '"]');
        const form = page.locator('#contact-form');
        const submit = form.locator('button[type="submit"]');
        const result = page.locator('#inquiry-result');
        async function checkLayout() {
            const problems = await page.evaluate(() => {
                const issues = [];
                const viewport = document.documentElement.clientWidth;
                if (document.documentElement.scrollWidth > viewport || viewport > window.innerWidth) issues.push('page overflow');
                const rects = [];
                for (const el of document.querySelectorAll('button, a, input, select, textarea, summary, #inquiry-result')) {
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
                assert.equal(await result.getAttribute('src'), null);
                assert.equal(await progress.textContent(), (total - 1) + ' of ' + total);
                if (id === 1273134022) await input(id).selectOption(answers.get(id));
                else await input(id).fill(answers.get(id));
            }
            assert.equal(await valid(), true);
            assert.equal(await progress.textContent(), total + ' of ' + total);
            await submit.click();
            const minimal = new URL(await result.getAttribute('src'));
            const expected = new Map([
                [name(2005620554), 'Example'], [name(1045781291), 'name@example.com'],
                [name(265513338), kind], ...required.map(id => [name(id), answers.get(id)]),
            ]);
            for (const link of [minimal, new URL(await page.locator('#review-tab').getAttribute('href'))]) {
                const entries = [...link.searchParams].filter(([key]) => key.startsWith('entry.'));
                assert.deepEqual(entries.sort(), [...expected].sort());
            }
            await page.locator('#edit-inquiry').click();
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
            await submit.click();
            await checkLayout();
            assert.equal(await page.locator('#review-heading').evaluate(el => el === document.activeElement), true);
            const url = new URL(await result.getAttribute('src'));
            assert.equal(url.origin + url.pathname, respondent);
            const query = url.searchParams;
            assert.equal(query.get('embedded'), 'true');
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
            await page.locator('#edit-inquiry').click();
            assert.equal(await input(839337160).inputValue(), 'Message');
        }
        // A drafted Other response must never leak into Advice or block review.
        await input(839337160).fill('');
        await input(265513338).selectOption('Advice');
        assert.equal(await page.locator('#required-count').textContent(), '4 of 4');
        await submit.click();
        const advice = new URL(await result.getAttribute('src')).searchParams;
        assert.equal(advice.get(name(1891019605)), answers.get(1891019605));
        for (const key of [name(1129953889), name(839337160), name(265513338) + '.other_option_response']) {
            assert.equal(advice.has(key), false);
        }
        await page.locator('#edit-inquiry').click();
        await input(265513338).selectOption('__other_option__');
        assert.equal(await input(1129953889).inputValue(), 'I would like a framed print.');
        await submit.click();
        const other = new URL(await result.getAttribute('src')).searchParams;
        assert.equal(other.has(name(839337160)), false);
        assert.equal(other.get(name(1129953889)), 'I would like a framed print.');
        await page.locator('#edit-inquiry').click();
        await input(265513338).selectOption(paths[0][0]);
        assert.equal(await input(1757351339).inputValue(), '2028-02-29');
        await input(445296389).selectOption('Google');
        await submit.click();
        const final = new URL(await result.getAttribute('src')).searchParams;
        assert.equal(final.has(name(445296389) + '.other_option_response'), false);
        assert.equal(final.has(name(265513338) + '.other_option_response'), false);
        await page.locator('#edit-inquiry').click();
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
        assert.deepEqual(unexpected, []);
        console.log(width + 'px: validation, branch isolation, draft retention, dates and Other prefill and inline booking passed');
        await page.close();
    }
} finally {
    await browser.close();
}
