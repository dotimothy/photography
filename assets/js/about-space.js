// Project stars from a common vanishing point. Near stars move faster and leave longer trails.
(() => {
    const canvas = document.getElementById('about-space');
    const context = canvas.getContext('2d');
    if (!context) return;

    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    let stars = [];
    let width, height, frame, lastTime;
    let lastScroll = window.scrollY;

    let arrivalTime;
    function syncFlight() {
        arrivalTime = document.body.classList.contains('about-3d-active') ? performance.now() : -Infinity;
    }
    document.addEventListener('about-view-change', syncFlight);
    syncFlight();

    function draw(time) {
        const elapsed = Math.min((time - lastTime) / 1000 || 0, 0.05);
        lastTime = time;
        const scroll = Math.abs(window.scrollY - lastScroll);
        lastScroll = window.scrollY;
        const burst = Math.max(0, 1 - (time - arrivalTime) / 1150) ** 2;
        const travel = motion.matches ? 0 : elapsed * (0.085 + burst * 1.6) + Math.min(scroll, 60) * 0.00018;
        context.clearRect(0, 0, width, height);
        for (const star of stars) {
            star.depth -= travel;
            if (star.depth < 0.08) star.depth += 1;
            const scale = 1 / star.depth;
            const x = width * (0.58 + star.x * scale);
            const y = height * (0.4 + star.y * scale);
            if (x < 0 || y < 0 || x > width || y > height) continue;
            context.globalAlpha = Math.min(0.95, 0.18 + scale * 0.13);
            context.strokeStyle = star.color;
            context.lineWidth = Math.min(2.4, scale * 0.65);
            const tail = motion.matches ? 0 : (0.012 + burst * 0.13) * scale;
            context.beginPath();
            context.moveTo(x - width * star.x * scale * tail, y - height * star.y * scale * tail);
            context.lineTo(x + 0.55, y + 0.55);
            context.stroke();
        }
        if (!document.hidden && !motion.matches) frame = requestAnimationFrame(draw);
    }

    function refresh() {
        cancelAnimationFrame(frame);
        if (document.hidden) return;
        width = canvas.clientWidth;
        height = canvas.clientHeight;
        const ratio = Math.min(devicePixelRatio, 2);
        canvas.width = Math.round(width * ratio);
        canvas.height = Math.round(height * ratio);
        context.setTransform(ratio, 0, 0, ratio, 0, 0);
        context.lineCap = 'round';
        const count = Math.min(1000, Math.max(320, Math.round(width * height / 1600)));
        if (count !== stars.length) {
            stars = Array.from({ length: count }, () => ({
                x: Math.random() - 0.58,
                y: Math.random() - 0.4,
                depth: 0.08 + Math.random(),
                color: Math.random() < 0.25 ? '#98c9ff' : '#f1eeea'
            }));
        }
        lastTime = performance.now();
        draw(lastTime);
    }

    window.addEventListener('resize', refresh);
    document.addEventListener('visibilitychange', refresh);
    motion.addEventListener('change', refresh);
    refresh();
})();
