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
