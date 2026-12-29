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
    const email = address.textContent.trim();
    status.textContent = '';
    try {
        await navigator.clipboard.writeText(email);
    } catch {
        // WebViews and insecure contexts can still allow a user-initiated copy.
        const input = document.createElement('textarea');
        input.value = email;
        input.readOnly = true;
        input.style.cssText = 'position:fixed;top:0;left:0;opacity:0;font-size:16px';
        document.body.append(input);
        let copied = false;
        try {
            input.focus({ preventScroll: true });
            input.select();
            input.setSelectionRange(0, email.length);
            copied = document.execCommand('copy');
        } catch {
            // Fall through to manual selection if both clipboard methods are blocked.
        } finally {
            input.remove();
            copy.focus({ preventScroll: true });
        }
        if (!copied) {
            selectAddress();
            return;
        }
    }
    status.textContent = 'Address Copied';
});

function selectAddress() {
    const range = document.createRange();
    range.selectNodeContents(address);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    status.textContent = 'Address Selected. Copy It To Your Clipboard.';
}

const returnLink = document.getElementById('portfolio-return');
const hostFrame = window.frameElement?.id === 'exhibit-iframe' ? window.frameElement : null;
const frameBack = hostFrame && window.parent.document.getElementById('close-iframe');
if (frameBack) {
    returnLink.addEventListener('click', event => {
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        frameBack.click();
    });
} else if (['2d', '3d'].includes(params.get('mode'))) {
    const home = new URL(returnLink.href);
    home.searchParams.set('mode', params.get('mode'));
    returnLink.href = home.href;
}

const form = document.getElementById('contact-form');
const kind = document.getElementById('inquiry-kind');
const sessionType = document.getElementById('session-type');
const samples = document.querySelector('.agreement-samples');
const sampleButtons = samples.querySelectorAll('[data-sample]');
const referral = document.getElementById('referral-source');
const other = document.getElementById('other-inquiry');
const otherReferral = document.getElementById('other-referral');
const branches = form.querySelectorAll('[data-kind]');
const helpPrompt = document.getElementById('help-prompt');
const progress = document.getElementById('inquiry-progress');
const count = document.getElementById('required-count');
const review = document.getElementById('inquiry-review');
const summary = document.getElementById('inquiry-summary');
const submissionPreview = document.getElementById('submission-preview');
const submittedAnswers = submissionPreview.querySelector('dl');
const confirmation = document.getElementById('inquiry-confirmation');
const sendStatus = document.getElementById('send-status');
const send = document.getElementById('send-inquiry');
const edit = document.getElementById('edit-inquiry');
const sendLabel = send.querySelector('span');

function toggleWriteIn(select, label) {
    const active = select.value === '__other_option__';
    label.hidden = !active;
    label.control.disabled = !active;
    label.control.required = active && select.required;
}

function updateSamples() {
    // Suggest relevant contracts without hiding any of the seven public templates.
    const selected = sessionType.matches(':enabled') && sessionType.selectedOptions[0]?.dataset.samples;
    const matches = selected ? selected.split(' ') : [];
    for (const button of sampleButtons) {
        button.closest('li').classList.toggle('session-match', matches.includes(button.dataset.sample));
    }
}

const preview = document.getElementById('sample-preview');
const sampleDocument = document.getElementById('sample-document');
const sampleTitle = document.getElementById('sample-title');
const previewStatus = document.getElementById('preview-status');
const openDocument = document.getElementById('open-document');
let previewTimer;

// Docs stops scaling the paper below about 440px. Fit the whole sheet on
// narrower phones while keeping native scrolling and pinch zoom available.
const previewSize = new ResizeObserver(([entry]) => {
    const frame = sampleDocument.querySelector('iframe');
    const width = entry.contentRect.width;
    if (!frame || !width) return;
    const scale = Math.min(1, width / 440);
    frame.style.width = frame.style.height = (100 / scale) + '%';
    frame.style.transform = 'scale(' + scale + ')';
});

function showSample(button) {
    // URLs come exclusively from the seven template links in the markup.
    const link = button.nextElementSibling;
    const title = document.getElementById(link.getAttribute('aria-describedby')).textContent;
    sampleTitle.textContent = title;
    openDocument.href = link.href;
    hostFrame?.setAttribute('data-agreement-open', '');
    preview.showModal();

    const frame = document.createElement('iframe');
    frame.title = title + ' — Read-Only Preview';
    frame.loading = 'lazy';
    frame.referrerPolicy = 'no-referrer';
    previewStatus.textContent = 'Loading preview…';
    function unavailable() {
        if (!frame.isConnected) return;
        clearTimeout(previewTimer);
        frame.remove();
        previewStatus.textContent = 'Preview unavailable. Open the document directly.';
    }
    // Cross-origin frames can fire load even for a blocked page. Always keep
    // the full document link visible, including on browsers that hide errors.
    frame.addEventListener('load', () => {
        if (!frame.isConnected) return;
        clearTimeout(previewTimer);
        previewStatus.textContent = 'Trouble viewing the preview?';
    });
    frame.addEventListener('error', unavailable);
    frame.src = link.href.replace(/\/edit$/, '/preview');
    previewTimer = setTimeout(unavailable, 15000);
    sampleDocument.replaceChildren(frame);
    previewSize.observe(sampleDocument);
    // Some browsers report a network error as a successful iframe load.
    // Probe reachability only for the selected document, without any cookies.
    fetch(frame.src, {
        method: 'HEAD', mode: 'no-cors', credentials: 'omit', referrerPolicy: 'no-referrer',
    }).catch(unavailable);
}

for (const button of sampleButtons) {
    button.addEventListener('click', () => showSample(button));
}
document.getElementById('sample-close').addEventListener('click', () => preview.close());
preview.addEventListener('click', event => {
    if (event.target === preview) preview.close();
});
preview.addEventListener('close', () => {
    clearTimeout(previewTimer);
    previewSize.disconnect();
    hostFrame?.removeAttribute('data-agreement-open');
    sampleDocument.replaceChildren();
    openDocument.removeAttribute('href');
});

function openContracts() {
    if (location.hash !== '#contracts') return;
    samples.open = true;
    samples.scrollIntoView({ block: 'start' });
}
window.addEventListener('hashchange', openContracts);
openContracts();

function updateInquiry() {
    for (const branch of branches) {
        // Disabled fieldsets keep drafts when switching but exclude them from FormData.
        branch.disabled = branch.hidden = branch.dataset.kind !== kind.value;
    }
    updateSamples();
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
    if (review.open) reviewAnswers();
}

form.addEventListener('input', () => {
    sendStatus.textContent = '';
    send.hidden = false;
    edit.hidden = true;
    submissionPreview.hidden = true;
    submittedAnswers.replaceChildren();
});
edit.addEventListener('click', () => {
    form.querySelector('input').focus({ preventScroll: true });
    form.scrollIntoView({ block: 'start' });
});
review.addEventListener('toggle', () => {
    if (review.open) reviewAnswers();
    else summary.replaceChildren();
});
form.addEventListener('input', updateInquiry);
form.addEventListener('change', updateInquiry);
window.addEventListener('pageshow', updateInquiry);
updateInquiry();

// Disabled branches never enter FormData. Both the preview and the submit action
// read the current values, even if the optional preview was never opened.
function collectAnswers() {
    const answers = new URLSearchParams();
    for (const [name, raw] of new FormData(form)) {
        const value = raw.trim();
        if (!value) continue;
        if (name === referral.name && value === '__other_option__' && !otherReferral.control.value.trim()) continue;
        answers.set(name, value);
    }
    return answers;
}

function reviewAnswers() {
    summary.replaceChildren(answerList(collectAnswers()));
    if (!summary.childElementCount) summary.textContent = 'Your answers will appear here as you fill out the form.';
}

function answerList(answers) {
    const list = document.createDocumentFragment();
    for (const [name, value] of answers) {
        if (name.endsWith('.other_option_response')) continue;

        const field = form.elements.namedItem(name);
        const label = field.labels[0].cloneNode(true);
        label.querySelector('input, select, textarea').remove();
        const title = document.createElement('dt');
        title.textContent = label.textContent.trim().replace(/ \(Optional\)$/, '');
        const answer = document.createElement('dd');
        const writeIn = answers.get(name + '.other_option_response');
        answer.textContent = writeIn ? 'Other — ' + writeIn : value;
        list.append(title, answer);
    }
    return list;
}

function showSubmission(list, { confirmed, message, sent }) {
    review.open = false;
    submittedAnswers.replaceChildren(list);
    submissionPreview.hidden = false;
    if (!confirmed) {
        send.hidden = Boolean(sent);
        edit.hidden = !sent;
        sendStatus.textContent = message;
        sendStatus.focus({ preventScroll: true });
        sendStatus.scrollIntoView({ block: 'start' });
    } else {
        confirmation.insertBefore(submissionPreview, document.getElementById('inquiry-call'));
        form.hidden = true;
        confirmation.hidden = false;
        form.reset();
        document.getElementById('confirmation-heading').focus({ preventScroll: true });
        confirmation.scrollIntoView({ block: 'start' });
    }
}

// The public form has five mutually exclusive sections between pages 0 and 6.
// Google stores earlier sections in partialResponse and receives the last page
// as regular fields. A write-in uses a flag there, unlike the literal list item "Other".
function googleSubmission(answers) {
    const page = form.querySelector('[data-kind]:enabled')?.dataset.page;
    if (!page) throw new Error('Unknown inquiry type');
    const previous = [];
    const body = new URLSearchParams({ fvv: '1', pageHistory: '0,' + page + ',6' });
    for (const [name, value] of answers) {
        if (form.elements.namedItem(name).closest('.inquiry-extras')) {
            body.set(name, value);
            continue;
        }
        if (name.endsWith('.other_option_response')) continue;
        const writeIn = answers.get(name + '.other_option_response');
        previous.push([null, Number(name.slice('entry.'.length)), [writeIn || value], writeIn ? 1 : 0]);
    }
    body.set('partialResponse', JSON.stringify([previous, null, null]));
    body.set('entry.1745300604_sentinel', '');
    body.set('entry.445296389_sentinel', '');
    body.set('submissionTimestamp', String(Date.now()));
    return body;
}

let lastAttempt;
let requestId;
let unconfirmed;
form.addEventListener('submit', async event => {
    event.preventDefault();
    if (send.disabled || form.hidden) return;
    updateInquiry();
    if (!form.reportValidity()) return;

    const answers = collectAnswers();
    // Snapshot labels and values before adding transport fields or resetting the form.
    const snapshot = answerList(answers);
    const payload = answers.toString();
    const endpoint = form.dataset.submitUrl;
    const uncertain = 'Delivery couldn’t be confirmed. Your answers are still here. Please email ' + address.textContent + ' before sending again.';
    if (!endpoint && payload === unconfirmed) {
        showSubmission(snapshot, { message: uncertain, sent: true });
        return;
    }

    send.disabled = true;
    sendLabel.textContent = 'Sending…';
    form.inert = true;
    sendStatus.textContent = '';
    submissionPreview.hidden = true;
    let result;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);
    try {
        const options = {
            method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer',
            signal: controller.signal,
        };
        if (!endpoint) {
            // Google does not expose a cross-origin receipt. Never infer acceptance
            // from an opaque response or clear the visitor's draft.
            await fetch(new URL('formResponse', form.action), {
                ...options, mode: 'no-cors', body: googleSubmission(answers),
            });
            unconfirmed = payload;
            result = { message: 'Request sent. ' + uncertain, sent: true };
            return;
        }

        if (lastAttempt !== payload) {
            requestId = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
            lastAttempt = payload;
        }
        answers.set('requestId', requestId);
        const response = await fetch(endpoint, { ...options, body: answers });
        if (!response.ok) throw new Error('Submission unavailable');
        const receipt = await response.json();
        if (receipt.requestId !== requestId) throw new Error('No matching receipt');
        if (receipt.ok !== true) {
            if (receipt.error === 'closed') {
                sendStatus.textContent = 'Inquiries are closed right now. Please email me instead.';
                return;
            }
            if (receipt.error === 'invalid') {
                sendStatus.textContent = 'Please check your answers and try again. For Other, use a description different from the listed choices.';
                return;
            }
            throw new Error('No confirmation');
        }

        lastAttempt = unconfirmed = null;
        result = { confirmed: true };
    } catch {
        result = { message: uncertain };
    } finally {
        clearTimeout(timer);
        form.inert = false;
        send.disabled = false;
        sendLabel.textContent = 'Submit Inquiry';
        if (result) showSubmission(snapshot, result);
    }
});
