import assert from 'node:assert/strict';
import test from 'node:test';
import { makeGestureReader } from '../assets/js/gallery-hand-controls.js';

function hand(x, y = 0.5, gap = 0.6) {
    const points = Array.from({ length: 21 }, () => ({ x, y }));
    points[5].x += 0.05;
    points[17].x -= 0.05;
    points[8].x = x + gap * 0.1;
    return points;
}

test('horizontal swipes in the mirrored preview navigate once, in either direction', () => {
    const detect = makeGestureReader();
    const result = [0.2, 0.3, 0.4, 0.5, 0.55].map((x, i) => detect(hand(x), i * 90));
    assert.deepEqual(result.filter(Boolean), ['next']);
    assert.deepEqual([0.6, 0.5, 0.39].map((x, i) => detect(hand(x), 1100 + i * 90)).filter(Boolean), ['previous']);
});

test('holding a pinch toggles once and it must reopen before the next toggle', () => {
    const detect = makeGestureReader();
    const pinch = hand(0.5, 0.5, 0.18);
    assert.equal(detect(pinch, 0), undefined);
    assert.equal(detect(pinch, 150), undefined);
    assert.equal(detect(pinch, 390), 'toggle');
    assert.equal(detect(hand(0.5, 0.5, 0.34), 1200), undefined);
    assert.equal(detect(pinch, 1300), undefined);
    detect(hand(0.5), 1400);
    detect(pinch, 1500);
    assert.equal(detect(pinch, 1900), 'toggle');
});

test('losing tracking, moving vertically, or drifting slowly cannot navigate', () => {
    const detect = makeGestureReader();
    detect(hand(0.1), 0);
    detect(null, 50);
    assert.equal(detect(hand(0.8), 90), undefined);
    assert.equal(detect(hand(0.78, 0.6), 160), undefined);
    assert.equal(detect(hand(0.57, 0.9), 230), undefined);
    for (let i = 0; i < 20; i++) assert.equal(detect(hand(0.1 + i * 0.02), 1000 + i * 150), undefined);
});

test('camera enumerates native sizes sharing a width and maximizes fps at the selected size', async () => {
    const { openHandCamera } = await import('../assets/js/hand-camera.js');
    const modes = [
        { width: 2304, height: 1536, frameRate: 24 },
        { width: 2304, height: 1296, frameRate: 48 },
        { width: 1152, height: 864, frameRate: 120 },
    ];
    let settings = modes[2];
    const camera = await openHandCamera({
        readyState: 'live',
        getCapabilities: () => ({
            width: { min: 1152, max: 2304 }, height: { min: 864, max: 1536 },
            frameRate: { min: 1, max: 120 }, resizeMode: ['none'],
        }),
        getSettings: () => settings,
        async applyConstraints(constraints) {
            const mode = modes.find(mode => Object.entries(constraints).every(([key, rule]) => {
                if (key === 'resizeMode') return true;
                if (key === 'frameRate') return !rule.exact || rule.exact <= mode.frameRate;
                return (!rule.exact || rule.exact === mode[key]) && (!rule.max || mode[key] <= rule.max);
            }));
            if (!mode) throw new DOMException('Unsupported mode', 'OverconstrainedError');
            settings = { ...mode, frameRate: constraints.frameRate?.exact || mode.frameRate };
        }
    });
    assert.deepEqual(settings, modes[0]);
    await camera.discover(() => {});
    assert.deepEqual(camera.sizes, ['2304x1536', '2304x1296', '1152x864']);
    assert.equal(camera.autoSize, '2304x1536');
    assert.equal(camera.highestRate('auto'), 24);
    assert.equal(camera.highestRate('2304x1296'), 48);
    assert.equal(camera.highestRate('1152x864'), 120);
    assert.deepEqual(settings, modes[0]);
    await camera.choose('1152x864', 'auto', () => {});
    assert.deepEqual(settings, modes[2]);
    await camera.choose('2304x1536', '120', () => {});
    assert.equal(camera.selected, '1152x864');
    assert.deepEqual(settings, modes[2]);
    assert.match(camera.message, /does not support/);
});
