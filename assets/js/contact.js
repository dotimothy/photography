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

const form = document.getElementById('contact-form');
const kind = document.getElementById('inquiry-kind');
const referral = document.getElementById('referral-source');
const other = document.getElementById('other-inquiry');
const otherReferral = document.getElementById('other-referral');
const branches = form.querySelectorAll('[data-kind]');
const helpPrompt = document.getElementById('help-prompt');
const progress = document.getElementById('inquiry-progress');
const count = document.getElementById('required-count');
const review = document.getElementById('inquiry-review');
const result = document.getElementById('inquiry-result');
const reviewTab = document.getElementById('review-tab');

function toggleWriteIn(select, label) {
    const active = select.value === '__other_option__';
    label.hidden = !active;
    label.control.disabled = !active;
    label.control.required = active && select.required;
}

function updateInquiry() {
    for (const branch of branches) {
        // Disabled fieldsets keep drafts when switching but exclude them from FormData.
        branch.disabled = branch.hidden = branch.dataset.kind !== kind.value;
    }
    toggleWriteIn(kind, other);
    toggleWriteIn(referral, otherReferral);
    const hasDescription = kind.value === 'Advice' || kind.value === '__other_option__';
    helpPrompt.textContent = hasDescription ? 'Additional Notes' : 'How Can I Help You?';

    // Only the active branch contributes required fields to validation and progress.
    const required = [...form.querySelectorAll('[required]:enabled')];
    for (const control of required) {
        control.setCustomValidity(control.value && !control.value.trim()
            ? 'Please enter an answer.' : '');
    }
    const completed = required.filter(control => control.validity.valid).length;
    progress.max = required.length;
    progress.value = completed;
    count.textContent = completed + ' of ' + required.length;
}

form.addEventListener('input', updateInquiry);
form.addEventListener('change', updateInquiry);
window.addEventListener('pageshow', updateInquiry);
updateInquiry();

// Google's multipage form owns page history, final submission and confirmation.
// Use the respondent prefill format (ISO dates and separate Other write-ins).
form.addEventListener('submit', event => {
    event.preventDefault();
    updateInquiry();
    if (!form.reportValidity()) return;
    const url = new URL(form.action);
    url.searchParams.set('usp', 'pp_url');
    for (const [name, value] of new FormData(form)) {
        if (!value.trim()) continue;
        if (name === referral.name && value === '__other_option__' && !otherReferral.control.value.trim()) continue;
        url.searchParams.set(name, value.trim());
    }
    reviewTab.href = url.href;
    url.searchParams.set('embedded', 'true');
    result.src = url.href;
    form.hidden = true;
    review.hidden = false;
    document.getElementById('review-heading').focus({ preventScroll: true });
    review.scrollIntoView({ block: 'start' });
});

document.getElementById('edit-inquiry').addEventListener('click', () => {
    result.removeAttribute('src');
    reviewTab.removeAttribute('href');
    review.hidden = true;
    form.hidden = false;
    form.querySelector('[required]').focus({ preventScroll: true });
    form.scrollIntoView({ block: 'start' });
});
