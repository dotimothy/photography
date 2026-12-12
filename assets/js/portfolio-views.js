const portfolioLinks = document.querySelectorAll('a.nav-card[data-gallery]');
const paths = new Set();
for (const link of portfolioLinks) {
    for (const page of ['index.html', 'immersive.html']) {
        paths.add(new URL(page, link.href).pathname);
    }
}

async function readViews(path) {
    const response = await fetch(
        'https://thedoshoots.goatcounter.com/counter/' + encodeURIComponent(path) + '.json'
    );
    if (response.status === 404) return 0;
    if (!response.ok) throw new Error('Visitor counter unavailable');
    const { count } = await response.json();
    const digits = String(count).replace(/[,.\s]/g, '');
    if (!/^\d+$/.test(digits)) throw new Error('Invalid visitor count');
    return Number(digits);
}

try {
    const counts = await Promise.all(Array.from(paths, readViews));
    const total = counts.reduce((sum, count) => sum + count, 0);
    const label = document.getElementById('portfolio-views');
    label.textContent = 'Portfolio Views · ' + total.toLocaleString();
    label.hidden = false;
} catch {
    // Keep the counter hidden if GoatCounter cannot provide the full total.
}
