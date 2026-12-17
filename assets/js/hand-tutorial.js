import { handZoomScale } from './hand-navigation.js';

// Draw the fingertip gesture alongside the result it produces in the portfolio.
const lessons = [
    ['Point and select', 'Choose Point. Move your whole hand to highlight a button. Hold until the ring fills to click. Move farther away to cancel, or pinch and release for a quicker click.'],
    ['Scroll and rotate', 'Point at an empty bottom corner to scroll down, or a top corner to scroll up. You can also pinch and drag to scroll. Use the same drag on the 3D camera or gear model to rotate it. Release to stop.'],
    ['Turn a page', 'Open your hand and sweep it sideways across the photo or About card. Swipe left for next or right for previous. Rest your hand before the next swipe.'],
    ['Zoom and pan', 'Choose Zoom and aim at a photo or scene with an open hand. Slowly close your hand to zoom in, or open it to zoom out. A full fist takes a fitted photo to 5×. Hold still to keep that zoom. Choose Pan, then touch your thumb to your middle finger and drag.'],
    ['Choose and type', 'Point at a menu or field until the ring fills. Select options and keys the same way. Choose Done to apply your text.'],
];

function ramp(t, start, end) {
    const n = Math.min(1, Math.max(0, (t - start) / (end - start)));
    return n * n * (3 - 2 * n);
}
const mix = (a, b, t) => a + (b - a) * t;

function draw(canvas, photos, lesson, t) {
    const ctx = canvas.getContext('2d');
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (canvas.width !== Math.round(440 * dpr)) {
        canvas.width = Math.round(440 * dpr);
        canvas.height = Math.round(196 * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, 440, 196);
    ctx.fillStyle = '#0a1820';
    ctx.fillRect(0, 0, 440, 196);
    const touch = lesson === 0 || lesson === 2 || lesson === 3 ? 0 : ramp(t, .12, .30) - ramp(t, .76, .87);
    const move = ramp(t, .35, .66) - ramp(t, .88, 1);
    const zoom = lesson === 3;
    const curl = zoom ? move : 0;
    const dy = lesson === 1 ? -26 * move : 0;
    const index = [mix(94, 92, curl), mix(49 + dy, 119, curl)];
    const middle = [mix(120, 111, curl), mix(46, 117, curl)];
    const thumb = zoom ? [mix(49, 106, curl), mix(95, 124, curl)] :
        [mix(49, index[0], touch), mix(95, index[1], touch)];
    ctx.lineCap = ctx.lineJoin = 'round';
    function line(points, color, width) {
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        ctx.beginPath();
        points.forEach(([x,y], i) => i ? ctx.lineTo(x,y) : ctx.moveTo(x,y));
        ctx.stroke();
    }
    function dot(x, y, radius, color) {
        ctx.fillStyle = color;
        ctx.beginPath(); ctx.arc(x, y, radius, 0, 2 * Math.PI); ctx.fill();
    }
    // Move the palm and fingers together for a page turn.
    ctx.save();
    if (lesson === 2) ctx.translate(-32 * move, 0);
    const palm = [[96,166],[73,131],[87,111],[108,105],[130,108],[147,119],[130,162]];
    ctx.beginPath();
    palm.forEach(([x,y], i) => i ? ctx.lineTo(x,y) : ctx.moveTo(x,y));
    ctx.closePath(); ctx.fillStyle = '#24444e'; ctx.fill();
    line([...palm,palm[0]], '#63848e', 2);
    const fingers = [
        [[73,131],[mix(55,62,touch),111],thumb],
        [[87,111],[mix(88,index[0],.75),75 + dy * .5 + 16 * curl],index],
        [[108,105],[113,73 + 16 * curl],middle],
        [[130,108],[141,85 + 8 * curl],[mix(137, 129, curl),mix(73, 120, curl)]],
        [[147,119],[158,100 + 4 * curl],[mix(154, 145, curl),mix(90, 128, curl)]],
    ];
    fingers.forEach((finger,i) => {
        const active = i === 0 || i === 1 || zoom;
        line(finger, active ? '#aadade' : '#526e79', active ? 6 : 5);
        dot(...finger[1], 3, '#678890');
    });
    dot(...index, 5, '#6ce8f4');
    dot(...thumb, 5, '#ffd38c');
    if (touch > .9) { ctx.beginPath(); ctx.arc(...index, 9, 0, Math.PI * 2); ctx.strokeStyle = '#ffd38c'; ctx.lineWidth = 2; ctx.stroke(); }

    ctx.restore();

    // The second half is a miniature gallery viewport.
    ctx.save();
    ctx.beginPath(); ctx.rect(205, 19, 216, 158); ctx.clip();
    ctx.fillStyle = '#21343a'; ctx.fillRect(205, 19, 216, 158);
    function photo(img, x, y, w, h) {
        if (!img.naturalWidth) return;
        const s = Math.max(w / img.naturalWidth, h / img.naturalHeight);
        ctx.save(); ctx.beginPath(); ctx.rect(x,y,w,h); ctx.clip();
        ctx.drawImage(img, x + (w-img.naturalWidth*s)/2, y + (h-img.naturalHeight*s)/2, img.naturalWidth*s, img.naturalHeight*s);
        ctx.restore();
    }
    const turn = lesson === 2 ? ramp(t,.46,.66) : 0;
    const scale = zoom ? handZoomScale(move) : 1;
    const scroll = lesson === 1 ? 80 * move : 0;
    photo(photos[0], 205 - 216 * turn - (scale - 1) * 90, 19 - scroll - (scale - 1)*66, 216*scale, 158*scale);
    if (lesson === 1) photo(photos[1], 205, 181 - scroll, 216, 158);
    if (lesson === 2) photo(photos[1], 421 - 216*turn, 19, 216, 158);
    if (lesson === 0) {
        const selected = t >= .43;
        ctx.fillStyle = selected ? '#8ce6ee' : '#0d1d25';
        ctx.fillRect(257, 80, 112, 38);
        ctx.strokeStyle = t < .09 ? '#536772' : '#8ce6ee'; ctx.lineWidth = 2; ctx.strokeRect(257,80,112,38);
        ctx.fillStyle = selected ? '#10222b' : '#ecf8f8';
        ctx.font = '600 16px system-ui'; ctx.textAlign = 'center';
        ctx.fillText(selected ? 'Opened' : 'Gallery', 313, 105);
    } else if (lesson === 4) {
        ctx.fillStyle = '#101722'; ctx.fillRect(212,60,202,100);
        ctx.fillStyle = '#ecf8f8'; ctx.font = '16px system-ui'; ctx.textAlign = 'left';
        ctx.fillText(t > .77 ? 'Photo' : 'Phot', 226, 89);
        ['i','o','p','Done'].forEach((key,i) => {
            ctx.fillStyle = i === 1 && touch > .9 ? '#36818a' : '#2f424f';
            ctx.fillRect(224 + i*43,102,i===3 ? 54 : 39,41);
            ctx.fillStyle = '#eef4f8'; ctx.textAlign = 'center';
            ctx.fillText(key, 224 + i*43 + (i===3 ? 27 : 19),128);
        });
    }
    const x = (lesson === 4 ? 286 : 313) - (lesson === 0 ? 74*(1-ramp(t,0,.13)) : 0);
    const y = (lesson === 0 || lesson === 4 ? 114 : 125) + dy * 2;
    dot(x,y,6,touch > .9 ? '#ffd38c' : '#82edff');
    if (lesson === 0 && t >= .16 && t < .43) {
        ctx.beginPath();
        ctx.arc(x, y, 11, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (t - .16) / .27);
        ctx.strokeStyle = '#82edff'; ctx.lineWidth = 3; ctx.stroke();
    }
    ctx.restore();
}

export function showHandTutorial(advanced = false) {
    const lastStep = advanced ? lessons.length - 1 : 0;
    const dialog = document.createElement('dialog');
    dialog.className = 'hand-tutorial';
    dialog.setAttribute('aria-labelledby', 'hand-guide-title');
    dialog.innerHTML = `<header><h2 id="hand-guide-title">One-Hand Tutorial</h2><button type="button" data-close>Close</button></header>
        <canvas width="440" height="196" aria-hidden="true"></canvas>
        <section aria-live="polite"><h3></h3><p></p></section>
        <footer><button type="button" data-play></button><button type="button" data-back>Back</button><button type="button" data-next>Next</button></footer>`;
    const canvas = dialog.querySelector('canvas'), play = dialog.querySelector('[data-play]');
    const back = dialog.querySelector('[data-back]'), next = dialog.querySelector('[data-next]');
    const photos = ['about-lakeside.jpg','about-bear-gulch.jpg'].map(name => {
        const img = new Image();
        img.src = new URL('../' + name, import.meta.url).href;
        return img;
    });
    let step = 0, frame = 0, start = 0, elapsed = 0;
    let playing = !matchMedia('(prefers-reduced-motion: reduce)').matches;
    function paint() {
        draw(canvas, photos, step, (elapsed % 3800) / 3800);
    }
    function tick(now) {
        elapsed = now - start;
        paint();
        frame = requestAnimationFrame(tick);
    }
    function render() {
        cancelAnimationFrame(frame);
        dialog.querySelector('h3').textContent = lessons[step][0];
        dialog.querySelector('p').textContent = advanced ? lessons[step][1] : 'Move one hand to steer. Hold over a button for one second to select it, or move away to cancel.';
        back.hidden = !advanced;
        back.disabled = step === 0;
        next.textContent = step === lastStep ? 'Done' : 'Next';
        play.textContent = playing ? 'Pause Animation' : 'Play Animation';
        start = performance.now() - elapsed;
        paint();
        if (playing) frame = requestAnimationFrame(tick);
    }
    function lesson(index) { step = index; elapsed = playing ? 0 : 2200; render(); }
    play.onclick = () => { playing = !playing; render(); };
    back.onclick = () => lesson(step - 1);
    next.onclick = () => step === lastStep ? dialog.close() : lesson(step + 1);
    dialog.querySelector('[data-close]').onclick = () => dialog.close();
    dialog.onclose = () => { cancelAnimationFrame(frame); dialog.remove(); };
    document.body.append(dialog);
    dialog.showModal();
    lesson(0);
    photos.forEach(img => { img.onload = () => { if (dialog.open && !playing) paint(); }; });
}
