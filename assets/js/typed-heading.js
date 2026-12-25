// Keep unrevealed text in flow, including any styled parts of the heading.
(() => {
    const heading = document.querySelector('h1');
    const motion = window.matchMedia?.('(prefers-reduced-motion: no-preference)');
    if (!heading?.textContent || !motion?.matches) return;
    const title = heading.textContent;
    const cursor = document.createElement('span');
    cursor.className = 'typing-cursor';
    heading.setAttribute('aria-label', title);

    const walker = document.createTreeWalker(heading, NodeFilter.SHOW_TEXT);
    const parts = [];
    while (walker.nextNode()) parts.push(walker.currentNode);

    let offset = 0;
    const runs = parts.map(node => {
        const text = node.data;
        const start = offset;
        offset += text.length;
        const remaining = document.createElement('span');
        remaining.style.visibility = 'hidden';
        remaining.textContent = text;
        node.data = '';
        node.after(remaining);
        return { node, text, start, remaining };
    });
    runs[0].node.after(cursor);

    let index = 0;
    function typeNext() {
        if (!motion.matches || ++index >= title.length) {
            cursor.remove();
            for (const { node, text, remaining } of runs) {
                node.data = text;
                remaining.remove();
            }
            heading.removeAttribute('aria-label');
            return;
        }
        for (const { node, text, start, remaining } of runs) {
            if (index <= start || index > start + text.length) continue;
            node.data = text.slice(0, index - start);
            remaining.textContent = text.slice(index - start);
            remaining.before(cursor);
            break;
        }
        setTimeout(typeNext, 30);
    }
    setTimeout(typeNext, 450);
})();
