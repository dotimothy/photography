import assert from 'node:assert/strict';
import test from 'node:test';
import { wristPosition } from '../assets/js/hand-calibration.js';
import { handPoint } from '../assets/js/hand-pointer.js';
import { createHandSwipe } from '../assets/js/hand-swipe.js';

test('an open palm turns once per horizontal sweep and ignores its return, vertical movement and finger-only motion', () => {
    const swipe = createHandSwipe();
    const surface = {};
    function sample(x, y, now, open = true, fingertipShift = 0) {
        const hand = Array.from({ length: 21 }, () => ({ x, y }));
        hand[5].x += 0.05; hand[17].x -= 0.05;
        for (const tip of [8, 12, 16, 20]) hand[tip].y -= open ? 0.15 : 0.01;
        hand[8].x += fingertipShift;
        return swipe.update(hand, 1, surface, now);
    }
    assert.equal(sample(0.4, 0.5, 0), undefined);
    assert.equal(sample(0.46, 0.5, 100), undefined);
    assert.deepEqual(sample(0.54, 0.5, 200), { surface, next: true });
    for (const [x, t] of [[0.46, 300], [0.4, 400], [0.4, 800], [0.4, 900], [0.34, 1000]]) assert.equal(sample(x, 0.5, t), undefined);
    assert.deepEqual(sample(0.26, 0.5, 1100), { surface, next: false });
    for (const motion of ['vertical', 'finger', 'closed']) {
        swipe.reset();
        for (const step of [0, 1, 2, 3]) {
            const distance = step * 0.06;
            assert.equal(sample(0.4 + (motion === 'closed' ? distance : 0), 0.5 + (motion === 'vertical' ? distance : 0),
                step * 90, motion !== 'closed', motion === 'finger' ? distance : 0), undefined);
        }
    }
});
import { readHandModel } from '../assets/js/hand-model.js';

test('hand model reports received bytes with and without a known size', async () => {
    for (const total of [0, 3]) {
        const stream = new ReadableStream({
            start(controller) {
                controller.enqueue(Uint8Array.of(1));
                controller.enqueue(Uint8Array.of(2, 3));
                controller.close();
            }
        });
        const response = new Response(stream, { headers: total ? { 'Content-Length': String(total) } : {} });
        const updates = [];
        const bytes = await readHandModel(response, (...update) => updates.push(update));
        assert.deepEqual([...bytes], [1, 2, 3]);
        assert.deepEqual(updates, [[0, total], [1, total], [3, total]]);
    }
});

test('hand model rejects failed, empty, and truncated downloads', async () => {
    const read = response => readHandModel(response, () => {});
    await assert.rejects(read(new Response(null, { status: 503 })), /HTTP 503/);
    await assert.rejects(read(new Response(null)), /Incomplete/);
    await assert.rejects(read(new Response(Uint8Array.of(1), { headers: { 'Content-Length': '2' } })), /Incomplete/);
});

test('whole-hand steering ignores finger pose and reaches every edge around a personal center', () => {
    const origin = { x: 0.42, y: 0.63 };
    const hand = Array.from({ length: 21 }, () => ({ ...origin }));
    hand[17].x += 0.1;
    const aim = () => wristPosition(handPoint(hand, 1, 1280, 800).wrist, origin, 1280, 800);
    for (const offset of [-0.15, -0.04, 0, 0.08]) {
        hand[8].y = origin.y + offset;
        hand[12].x = origin.x - offset;
        assert.deepEqual(aim(), { x: 640, y: 400 });
    }
    hand[0] = { x: origin.x + 0.15, y: origin.y - 0.17 };
    assert.ok(aim().x < 0 && aim().y < 0);
    hand[0] = { x: origin.x - 0.15, y: origin.y + 0.17 };
    assert.ok(aim().x > 1280 && aim().y > 800);
});

test('raw fingertip measurements can extend past all four edges with a stationary wrist', () => {
    const hand = Array.from({ length: 21 }, () => ({ x: 0.50, y: 0.60 }));
    hand[17].x = 0.60;
    for (const aspect of [1, 4 / 3, 16 / 9]) {
        hand[8] = { x: 0.565, y: 0.60 - 0.105 * aspect };
        const topLeft = handPoint(hand, aspect, 900, 600);
        hand[8] = { x: 0.435, y: 0.60 - 0.006 * aspect };
        const bottomRight = handPoint(hand, aspect, 900, 600);
        assert.ok(topLeft.x < 0 && topLeft.y < 0);
        assert.ok(bottomRight.x > 900 && bottomRight.y > 600);
    }
});

test('moving a finger a tenth of a palm width changes the raw fingertip measurement by at most 11% of either screen axis', () => {
    const hand = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.6 }));
    hand[17].x = 0.6;
    hand[8] = { x: 0.5, y: 0.545 };
    const start = handPoint(hand, 1, 1000, 1000);
    hand[8] = { x: 0.49, y: 0.555 };
    const end = handPoint(hand, 1, 1000, 1000);
    assert.ok(end.x > start.x && end.x - start.x <= 110);
    assert.ok(end.y > start.y && end.y - start.y <= 110);
});

test('wrist drift and distance from the webcam preserve palm-relative landmarks', () => {
    const hand = Array.from({ length: 21 }, () => ({ x: 0.40, y: 0.50 }));
    hand[17].x = 0.50;
    hand[8] = { x: 0.38, y: 0.42 };
    hand[4] = { x: 0.43, y: 0.46 };
    hand[12] = { x: 0.44, y: 0.46 };
    const before = handPoint(hand, 4 / 3, 900, 600);
    const moved = hand.map(({ x, y }) => ({ x: x * 1.2 + 0.12, y: y * 1.2 - 0.18 }));
    const after = handPoint(moved, 4 / 3, 900, 600);
    for (const key of ['x', 'y', 'gripX', 'gripY', 'gap', 'middleGap']) {
        assert.ok(Math.abs(after[key] - before[key]) < 1e-8, key);
    }
    assert.notEqual(after.cameraX, before.cameraX);
});

test('open palm and fist are distinct from an index pinch or pointing pose', () => {
    const hand = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.6, z: 0 }));
    const curl = points => handPoint(points, 4 / 3, 900, 600).curl;
    function bend(base, curled) {
        const x = 0.5 + (base - 11) * 0.006;
        for (let j = 0; j < 4; j++) {
            const reach = curled ? [0, 0.05, 0.04, 0.01][j] : 0.035 * j;
            hand[base + j] = { x, y: 0.52 - reach, z: curled && j > 1 ? -0.02 : 0 };
        }
    }
    for (const base of [5, 9, 13, 17]) bend(base, false);
    assert.equal(curl(hand), 0);
    // Partially curl just the index on the way into a pinch.
    const slightlyBent = { ...hand[8], y: hand[7].y + 0.009 };
    hand[8] = slightlyBent;
    assert.equal(curl(hand), 0);
    bend(5, true);
    hand[4] = { ...hand[8] };
    assert.equal(curl(hand), null);
    for (const base of [9, 13, 17]) bend(base, true);
    assert.equal(curl(hand), 1);
    const mirrored = hand.map(({ x, y, z }) => ({ x: 1 - 0.8 * x, y: 0.8 * y + 0.1, z: 0.8 * z }));
    assert.equal(curl(mirrored), 1);
    bend(5, false);
    assert.equal(curl(hand), null);
    // A straight pointing finger with only slightly bent neighbours must
    // also stay out of zoom, even when the outer fingers move together.
    for (const base of [9, 13, 17]) {
        bend(base, false);
        hand[base + 3].y = hand[base + 2].y + 0.009;
    }
    assert.equal(curl(hand), null);
});

test('a small but usable palm survives reacquisition and collapsed landmarks are rejected', () => {
    const hand = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5 }));
    assert.equal(handPoint(hand, 1, 1280, 800), null);
    hand[17].x += 0.031;
    hand[8].y -= 0.02;
    const point = handPoint(hand, 1, 1280, 800);
    assert.ok(Number.isFinite(point.x) && Number.isFinite(point.y));
});

test('camera discovers higher rates and restores the preferred 30 FPS or the supported fallback', async () => {
    const { openHandCamera } = await import('../assets/js/hand-camera.js');
    const modes = [
        { width: 2304, height: 1536, frameRate: 24 },
        { width: 2304, height: 1296, frameRate: 48 },
        { width: 1152, height: 864, frameRate: 120 },
    ];
    let settings = modes[0];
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
            settings = { ...mode, frameRate: constraints.frameRate?.exact || Math.min(constraints.frameRate?.ideal ?? Infinity, mode.frameRate) };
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
    assert.deepEqual(settings, { ...modes[2], frameRate: 30 });
    await camera.choose('2304x1536', '120', () => {});
    assert.equal(camera.selected, '1152x864');
    assert.deepEqual(settings, { ...modes[2], frameRate: 30 });
    assert.match(camera.message, /does not support/);
});
