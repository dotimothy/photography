import assert from 'node:assert/strict';
import test from 'node:test';
import { screenCoordinate } from '../assets/js/hand-pointer.js';

test('the center 60% of camera travel reaches both edges and retains drag overshoot', () => {
    assert.equal(screenCoordinate(0.5, 900), 450);
    assert.equal(screenCoordinate(0.2, 900), 0);
    assert.ok(Math.abs(screenCoordinate(0.8, 900) - 900) < 1e-8);
    assert.ok(screenCoordinate(0.15, 900) < 0);
    assert.ok(screenCoordinate(0.85, 900) > 900);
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
