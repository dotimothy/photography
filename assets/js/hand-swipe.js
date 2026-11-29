// Measure the palm in camera coordinates so pointing or curling a finger cannot turn a page.
export function createHandSwipe() {
    let samples = [], rest = null;
    function reset() { samples = []; rest = null; }
    function update(hand, aspect, surface, now) {
        if (!hand) { samples = []; return; }
        const distance = (a, b) => Math.hypot((hand[a].x - hand[b].x) * aspect, hand[a].y - hand[b].y);
        const palm = Math.max(distance(5, 17), distance(0, 9) * 0.8);
        const open = [8, 12, 16, 20].filter(tip => hand[tip] && hand[tip - 2] &&
            distance(0, tip) > distance(0, tip - 2) + palm * 0.22);
        if (open.length < 3) { samples = []; return; }
        const x = (hand[0].x + hand[5].x + hand[9].x + hand[17].x) / 4;
        const y = (hand[0].y + hand[5].y + hand[9].y + hand[17].y) / 4;
        if (rest) {
            if (Math.hypot(x - rest.x, (y - rest.y) / aspect) > 0.025) rest = { x, y, since: now };
            if (now - rest.since < 350) return;
            rest = null;
        }
        samples = samples.filter(sample => now - sample.time <= 480);
        const first = samples[0], previous = samples.at(-1);
        samples.push({ x, y, time: now, surface });
        if (!first?.surface || samples.length < 3) return;
        const dx = x - first.x;
        if (Math.abs(dx) < Math.max(0.10, 0.75 * palm / aspect) ||
            Math.abs(dx) < 1.7 * Math.abs(y - first.y) / aspect ||
            (previous.x - first.x) / dx < 0.35) return;
        samples = [];
        rest = { x, y, since: now };
        // Camera x increases on a leftward sweep in the mirrored preview.
        return { surface: first.surface, next: dx > 0 };
    }
    return { update, reset };
}
