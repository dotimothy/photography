// Load Calendly on demand and keep the selected time when reopening.
const bookingLink = document.querySelector('[data-booking]');
const inquiryForm = bookingLink?.closest('#contact-form');
if (bookingLink && (inquiryForm || window.HTMLDialogElement?.prototype.showModal)) {
    const externalUrl = bookingLink.href;
    let syncRequest;
    const inquiry = document.getElementById('inquiry-kind');
    const types = new Map([
        ['photoshoot', 'Photoshoot (San Jose, CA)'],
        ['editing', 'Photo Editing'],
        ['website', 'Website Design'],
        ['advice', 'Advice'],
        ['other', 'Other'],
    ]);
    function contactType() {
        const label = inquiry?.selectedOptions[0]?.textContent;
        return [...types].find(([, name]) => name === label)?.[0] || '';
    }
    const request = new URLSearchParams(location.search).get('request');
    let selected = types.has(request) ? request : contactType();
    function bookingUrl() {
        const url = new URL('?booking=1', location.href);
        if (selected) url.searchParams.set('request', selected);
        return url.href;
    }
    const standalone = new URLSearchParams(location.search).get('booking') === '1';
    // New tabs also need our theme. Keep the original URL for script failures.
    bookingLink.href = bookingUrl();
    inquiry?.addEventListener('change', () => {
        if (selected === contactType()) return;
        selected = contactType();
        syncRequest?.();
        bookingLink.href = bookingUrl();
    });
    if (!inquiryForm) bookingLink.setAttribute('aria-haspopup', 'dialog');
    bookingLink.addEventListener('click', event => {
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;

        event.preventDefault();
        openBooking();
    });
    const host = window.frameElement?.id === 'exhibit-iframe' ? window.frameElement : null;
    function switchPanel(outgoing, incoming) {
        outgoing.hidden = true;
        incoming.hidden = false;
        if (!window.matchMedia('(prefers-reduced-motion: no-preference)').matches) return;

        const offset = incoming === inquiryForm ? -12 : 12;
        incoming.animate?.([
            { opacity: 0, transform: `translateY(${offset}px)` },
            { opacity: 1, transform: 'translateY(0)' },
        ], { duration: 280, easing: 'cubic-bezier(.2, .7, .3, 1)' });
    }
    function show(dialog) {
        if (inquiryForm) {
            switchPanel(inquiryForm, dialog);
            dialog.querySelector('h2').focus({ preventScroll: true });
            if (dialog.getBoundingClientRect().top < 0) dialog.scrollIntoView({ block: 'start' });
            return;
        }
        if (dialog.matches(':modal')) return;
        dialog.showModal();
        host?.setAttribute('data-booking-open', '');
    }
    if (standalone) openBooking();

    function openBooking() {
        const existing = document.querySelector('.booking-dialog, .booking-inline');
        if (existing) {
            show(existing);
            return;
        }

        const dialog = document.createElement(inquiryForm ? 'section' : 'dialog');
        dialog.className = inquiryForm ? 'booking-inline' : 'booking-dialog';
        dialog.setAttribute('aria-labelledby', 'booking-title');
        dialog.innerHTML = `
            <div class="booking-bar">
                <h2 id="booking-title">Book A Call</h2>
                <a target="_blank" rel="noopener"></a>
                <button type="button" class="booking-refresh" title="Refresh Calendar" aria-label="Refresh Calendar">
                    <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                        <path d="M20 11a8 8 0 1 0-2 6M20 4v7h-7"/>
                    </svg>
                </button>
                <button type="button" class="booking-close" autofocus title="Close Calendar" aria-label="Close Calendar">×</button>
            </div>
            <label class="booking-request">
                <span>Request Type</span>
                <select aria-describedby="booking-request-note">
                    <option value="">Select A Type (Optional)</option>
                </select>
                <small id="booking-request-note">Changing type resets the calendar.</small>
            </label>
            <div class="booking-calendar">
                <div class="calendly-inline-widget"></div>
            </div>`;
        const tab = dialog.querySelector('a');
        function setTab(url, label) {
            tab.href = url;
            tab.title = label;
            tab.setAttribute('aria-label', label);
            tab.textContent = inquiryForm ? '↗' : label + ' ↗';
        }
        function resetTab() {
            tab.hidden = standalone;
            setTab(bookingLink.href, 'Open In A New Tab');
        }
        const close = dialog.querySelector('.booking-close');
        if (inquiryForm) {
            const title = dialog.querySelector('h2');
            title.tabIndex = -1;
            dialog.querySelector('.booking-bar').after(title);
            dialog.querySelector('.booking-request small').textContent = 'Changing type resets your selection.';
            close.removeAttribute('autofocus');
            close.textContent = close.title = 'Back To Inquiry';
            close.setAttribute('aria-label', close.title);
            close.className = 'contact-control booking-back';
            tab.before(close);
            close.addEventListener('click', () => {
                switchPanel(dialog, inquiryForm);
                bookingLink.focus({ preventScroll: true });
                bookingLink.scrollIntoView({ block: 'nearest' });
            });
        } else {
            close.addEventListener('click', () => dialog.close());
        }
        const widget = dialog.querySelector('.calendly-inline-widget');
        let loading;
        let loadingTimeout;
        function setLoading(active) {
            if (!loading) return;
            clearTimeout(loadingTimeout);
            loading.hidden = !active;
            // Keep the calendar usable if the widget never signals readiness.
            if (active) loadingTimeout = setTimeout(() => { loading.hidden = true; }, 8000);
        }
        if (inquiryForm) {
            widget.dataset.resize = 'true';
            loading = document.createElement('div');
            loading.className = 'booking-loading';
            loading.setAttribute('role', 'status');
            loading.textContent = 'Loading available times…';
            widget.before(loading);
            window.addEventListener('message', event => {
                if (event.origin !== new URL(externalUrl).origin ||
                    event.source !== widget.querySelector('iframe')?.contentWindow) return;
                if (event.data?.event === 'calendly.event_type_viewed') setLoading(false);
            });
        }
        const type = dialog.querySelector('select');
        for (const [value, name] of types) type.add(new Option(name, value));
        type.value = selected;
        function updateRequest() {
            selected = type.value;
            bookingLink.href = bookingUrl();
            // The event's first invitee question is the editable meeting notes.
            // Only send the fixed category, never the inquiry form's free text.
            const schedule = new URL(externalUrl);
            if (selected) schedule.searchParams.set('a1', 'Request type: ' + types.get(selected));
            if (widget.dataset.failed) setTab(schedule.href, 'Open In Calendly');
            else resetTab();
            // Calendly decodes percent escapes but treats URLSearchParams' + as text.
            widget.dataset.url = schedule.href.replaceAll('+', '%20');
            const frame = widget.querySelector('iframe');
            if (frame) {
                const url = new URL(frame.src);
                if (selected) url.searchParams.set('a1', schedule.searchParams.get('a1'));
                else url.searchParams.delete('a1');
                setLoading(true);
                frame.src = url.href.replaceAll('+', '%20');
            }
        }
        syncRequest = () => {
            type.value = selected;
            updateRequest();
        };
        type.addEventListener('change', updateRequest);
        updateRequest();
        dialog.querySelector('.booking-refresh').addEventListener('click', () => {
            const frame = widget.querySelector('iframe');
            if (frame) {
                setLoading(true);
                frame.src = frame.src;
            } else if (widget.dataset.failed) loadWidget();
        });
        if (host && !inquiryForm) {
            const restore = () => host.removeAttribute('data-booking-open');
            dialog.addEventListener('close', restore);
            window.addEventListener('pagehide', restore);
        }
        if (inquiryForm) inquiryForm.after(dialog);
        else document.body.append(dialog);
        show(dialog);

        function loadWidget() {
            resetTab();
            setLoading(true);
            delete widget.dataset.failed;
            widget.replaceChildren();
            const script = document.createElement('script');
            script.src = 'https://assets.calendly.com/assets/external/widget.js';
            script.async = true;
            script.onerror = () => {
                setLoading(false);
                script.remove();
                widget.dataset.failed = 'true';
                tab.hidden = false;
                updateRequest();
                widget.textContent = 'The calendar could not load. Refresh the calendar or open it in Calendly.';
            };
            document.head.append(script);
        }
        loadWidget();
    }
}
