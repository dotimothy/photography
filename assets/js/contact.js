const params = new URLSearchParams(location.search);
const clean = (key) => (params.get(key) || '').replace(/[\r\n\t]/g, ' ').trim().slice(0, 120);
const frame = [clean('collection'), clean('frame')].filter(Boolean).join(' / ');
const address = document.getElementById('contact-address');
const mail = document.getElementById('contact-mail');
const copy = document.getElementById('contact-copy');
const status = document.getElementById('contact-status');

if (frame) {
    const subject = encodeURIComponent(`Print Inquiry — ${frame}`);
    const body = encodeURIComponent(`Photograph: ${frame}\r\nPrint size: \r\nShipping destination: `);
    mail.href = `mailto:${address.textContent}?subject=${subject}&body=${body}`;
}

copy.hidden = false;
copy.addEventListener('click', async () => {
    try {
        await navigator.clipboard.writeText(address.textContent);
        status.textContent = 'Address Copied';
    } catch {
        const range = document.createRange();
        range.selectNodeContents(address);
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        status.textContent = 'Address Selected. Copy It To Your Clipboard.';
    }
});

const returnLink = document.getElementById('portfolio-return');
if (window.frameElement?.id === 'exhibit-iframe') {
    const close = window.parent.document.getElementById('close-iframe');
    if (close) returnLink.addEventListener('click', event => {
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        close.click();
    });
}

const kind = document.getElementById('inquiry-kind');
const other = document.getElementById('other-inquiry');
function updateOtherInquiry() {
    const selected = kind.value === '__other_option__';
    other.hidden = !selected;
    other.control.disabled = !selected;
    other.control.required = selected;
}
kind.addEventListener('change', updateOtherInquiry);
updateOtherInquiry();

const form = document.getElementById('contact-form');
const send = form.querySelector('button[type="submit"]');
const receipt = document.querySelector('.inquiry-receipt');
const inquiryStatus = document.getElementById('inquiry-status');
let pending;

form.addEventListener('submit', event => {
    if (pending) {
        event.preventDefault();
        return;
    }
    receipt.open = false;
    receipt.hidden = true;
    send.disabled = true;
    inquiryStatus.textContent = 'Sending your inquiry…';
    pending = setTimeout(() => {
        pending = null;
        send.disabled = false;
        inquiryStatus.textContent = 'No confirmation received. Please check before sending again.';
    }, 30000);
});

// Cross-origin navigation cannot tell us whether Google accepted the response.
document.getElementById('inquiry-result').addEventListener('load', () => {
    if (!pending) return;
    clearTimeout(pending);
    pending = null;
    send.disabled = false;
    inquiryStatus.textContent = 'Check the response below to confirm delivery.';
    receipt.hidden = false;
});

const motion = window.matchMedia?.('(prefers-reduced-motion: no-preference)');
if (motion?.matches && 'IntersectionObserver' in window) {
    const observer = new IntersectionObserver(entries => {
        for (const entry of entries) {
            if (entry.isIntersecting) reveal(entry.target);
        }
    });

    function reveal(section) {
        section.classList.remove('is-waiting');
        observer.unobserve(section);
    }

    for (const section of document.querySelectorAll('.form-intro, .email-section')) {
        if (section.getBoundingClientRect().top < window.innerHeight) continue;
        section.classList.add('reveal-on-scroll', 'is-waiting');
        section.addEventListener('focusin', () => reveal(section), { once: true });
        observer.observe(section);
    }
}

// Keep the unrevealed text in flow so the centered title stays still.
if (motion?.matches) {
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
        if (!motion.matches || ++index >= title.length) {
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
