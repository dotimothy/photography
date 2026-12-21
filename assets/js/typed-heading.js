// Keep the unrevealed text in flow so the centered title stays still.
if (window.matchMedia?.('(prefers-reduced-motion: no-preference)').matches) {
    const heading = document.querySelector('h1');
    const title = heading.textContent;
    const typed = document.createTextNode('');
    const cursor = document.createElement('span');
    const remaining = document.createElement('span');
    cursor.className = 'typing-cursor';
    remaining.style.visibility = 'hidden';
    remaining.textContent = title;
    heading.setAttribute('aria-label', title);
    heading.replaceChildren(typed, cursor, remaining);

    let index = 0;
    function typeNext() {
        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || ++index >= title.length) {
            heading.textContent = title;
            heading.removeAttribute('aria-label');
            return;
        }
        typed.data = title.slice(0, index);
        remaining.textContent = title.slice(index);
        setTimeout(typeNext, 30);
    }
    setTimeout(typeNext, 450);
}
