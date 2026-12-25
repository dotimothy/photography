// Load Calendly on demand and keep the selected time when reopening.
const bookingLink = document.querySelector('[data-booking]');
if (bookingLink && window.HTMLDialogElement?.prototype.showModal) {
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
    bookingLink.setAttribute('aria-haspopup', 'dialog');
    bookingLink.addEventListener('click', event => {
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;

        event.preventDefault();
        openBooking();
    });
    const host = window.frameElement?.id === 'exhibit-iframe' ? window.frameElement : null;
    function show(dialog) {
        if (dialog.matches(':modal')) return;
        dialog.showModal();
        host?.setAttribute('data-booking-open', '');
    }
    if (standalone) openBooking();

    function openBooking() {
        const existing = document.querySelector('.booking-dialog');
        if (existing) {
            show(existing);
            return;
        }

        const dialog = document.createElement('dialog');
        dialog.className = 'booking-dialog';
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
            tab.textContent = label + ' ↗';
        }
        function resetTab() {
            tab.hidden = standalone;
            setTab(bookingLink.href, 'Open In A New Tab');
        }
        const close = dialog.querySelector('.booking-close');
        close.addEventListener('click', () => dialog.close());
        const widget = dialog.querySelector('.calendly-inline-widget');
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
                frame.src = url.href;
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
            if (frame) frame.src = frame.src;
            else if (widget.dataset.failed) loadWidget();
        });
        if (host) {
            const restore = () => host.removeAttribute('data-booking-open');
            dialog.addEventListener('close', restore);
            window.addEventListener('pagehide', restore);
        }
        document.body.append(dialog);
        show(dialog);

        function loadWidget() {
            resetTab();
            delete widget.dataset.failed;
            widget.replaceChildren();
            const script = document.createElement('script');
            script.src = 'https://assets.calendly.com/assets/external/widget.js';
            script.async = true;
            script.onerror = () => {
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
