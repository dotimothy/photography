import { navigationSurface, moveSurface } from './hand-navigation.js';

// MediaPipe gives normalized, unmirrored landmarks. Leave a margin around the
// camera image so every corner of the viewport is reachable with one hand.
function screenCoordinate(value, size) {
    return Math.max(0, Math.min(size - 1, (value - 0.1) * size / 0.8));
}

function handPoint(points) {
    const distance = (a, b) => Math.hypot(points[a].x - points[b].x, points[a].y - points[b].y);
    const palm = distance(5, 17);
    if (palm < 0.035) return null;
    return { x: screenCoordinate(1 - points[8].x, innerWidth), y: screenCoordinate(points[8].y, innerHeight),
        gap: distance(4, 8) / palm };
}

function hitAt(x, y) {
    let doc = document;
    let element = doc.elementFromPoint(x, y);
    while (element?.tagName === 'IFRAME' && element.contentDocument) {
        const rect = element.getBoundingClientRect();
        x = (x - rect.left) * element.offsetWidth / rect.width - element.clientLeft;
        y = (y - rect.top) * element.offsetHeight / rect.height - element.clientTop;
        doc = element.contentDocument;
        element = doc.elementFromPoint(x, y);
    }
    return { doc, element, x, y };
}

function clickTarget(element) {
    return element?.closest('button, a[href], input, label, select, summary, [role="button"]') || element;
}

function scrollContainer(element) {
    const doc = element.ownerDocument;
    for (let node = element; node; node = node.parentElement) {
        const style = doc.defaultView.getComputedStyle(node);
        if ((node.scrollHeight > node.clientHeight && /auto|scroll/.test(style.overflowY)) ||
            (node.scrollWidth > node.clientWidth && /auto|scroll/.test(style.overflowX))) return node;
    }
    return doc.scrollingElement;
}

function dispatch(target, type, point, buttons) {
    const view = target.ownerDocument.defaultView;
    if (!view) return;
    const pointer = type.startsWith('pointer');
    const EventType = pointer ? view.PointerEvent : view.MouseEvent;
    target.dispatchEvent(new EventType(type, {
        view, bubbles: true, cancelable: true, clientX: point.x, clientY: point.y,
        button: 0, buttons, pointerType: 'pen', pointerId: 9271, isPrimary: true,
    }));
}

export function createHandPointer() {
    const cursor = document.createElement('div');
    cursor.className = 'hand-cursor';
    cursor.setAttribute('aria-hidden', 'true');
    let position, press, choices, pair, armed = false;

    function closeChoices() {
        choices?.remove();
        choices = null;
    }

    // A camera gesture cannot open the operating system's native select popup.
    function openChoices(select) {
        const doc = select.ownerDocument;
        const rect = select.getBoundingClientRect();
        choices = doc.createElement('div');
        choices.className = 'hand-choices';
        choices.setAttribute('popover', 'auto');
        for (const option of select.options) {
            const button = doc.createElement('button');
            button.type = 'button';
            button.textContent = option.label;
            button.disabled = option.disabled;
            button.setAttribute('aria-pressed', String(option.selected));
            button.onclick = () => {
                select.value = option.value;
                select.dispatchEvent(new doc.defaultView.Event('input', { bubbles: true }));
                select.dispatchEvent(new doc.defaultView.Event('change', { bubbles: true }));
                closeChoices();
                select.focus({ preventScroll: true });
            };
            choices.append(button);
        }
        (doc.querySelector('dialog:modal') || doc.fullscreenElement || doc.body).append(choices);
        choices.showPopover?.();
        const size = choices.getBoundingClientRect();
        choices.style.left = Math.max(4, Math.min(rect.left, doc.documentElement.clientWidth - size.width - 4)) + 'px';
        choices.style.top = Math.max(4, Math.min(rect.bottom, doc.documentElement.clientHeight - size.height - 4)) + 'px';
    }

    function moveSlider(input, point) {
        const rect = input.getBoundingClientRect();
        const ratio = Math.min(1, Math.max(0, (point.x - rect.left) / rect.width));
        const min = Number(input.min || 0), max = Number(input.max || 100);
        input.valueAsNumber = min + ratio * (max - min);
        input.dispatchEvent(new input.ownerDocument.defaultView.Event('input', { bubbles: true }));
    }

    function reset() {
        closeChoices();
        if (press?.scene && press.doc.defaultView) {
            // Cancel the site's tap recognizer and release the scene's drag listeners.
            dispatch(press.element, 'pointercancel', press.last, 0);
            dispatch(press.doc.documentElement, 'pointerup', press.last, 0);
            dispatch(press.element, 'mouseup', press.last, 0);
        }
        cursor.remove();
        cursor.classList.remove('two-hands', 'pinched');
        pair = null;
        press = position = null;
        armed = false;
    }

    function updatePair(a, b) {
        if (!pair) {
            reset(); // A second hand takes ownership before a pending tap can fire.
            pair = { armed: false, last: null };
        }
        const x = (a.x + b.x) / 2, y = (a.y + b.y) / 2;
        const span = Math.hypot(a.x - b.x, a.y - b.y);
        const hit = hitAt(x, y);
        const surface = navigationSurface(hit.element);
        if (a.gap > 0.43 || b.gap > 0.43) {
            pair.last = null;
            pair.armed = true;
        }
        const layer = document.querySelector('dialog:modal') || document.fullscreenElement || document.body;
        if (cursor.parentNode !== layer) layer.append(cursor);
        cursor.style.left = x + 'px';
        cursor.style.top = y + 'px';
        cursor.classList.add('two-hands');
        if (pair.last && (surface !== pair.last.surface || span < 36)) {
            pair.last = null;
            pair.armed = false;
        }
        if (!pair.last && pair.armed && a.gap < 0.27 && b.gap < 0.27 && surface && span >= 36) {
            pair.last = { surface, x: hit.x, y: hit.y, span };
            pair.armed = false;
        }
        const last = pair.last;
        cursor.classList.toggle('pinched', Boolean(last));
        if (!last) return;
        let dx = hit.x - last.x, dy = hit.y - last.y, scale = span / last.span;
        if (Math.hypot(dx, dy) < 3) dx = dy = 0;
        if (Math.abs(Math.log(scale)) < 0.018) scale = 1;
        if (!dx && !dy && scale === 1) return;
        moveSurface(surface, { x: last.x, y: last.y, dx, dy, scale });
        last.x += dx;
        last.y += dy;
        if (scale !== 1) last.span = span;
    }

    function update(hands, mode) {
        const first = hands[0] && handPoint(hands[0]);
        const second = mode === 'two' && hands[1] && handPoint(hands[1]);
        if (first && second) { updatePair(first, second); return; }
        if (pair) reset();
        if (!first) { reset(); return; }
        const { x, y, gap } = first;
        position = position ? { x: position.x + (x - position.x) * 0.7, y: position.y + (y - position.y) * 0.7 } : { x, y };
        const hit = hitAt(position.x, position.y);
        if (!hit.element || (press && (hit.doc !== press.doc || !press.element.isConnected))) { reset(); return; }
        const topChoice = choices?.ownerDocument === document && choices.matches(':popover-open');
        const layer = (topChoice && choices) || document.querySelector('dialog:modal') || document.fullscreenElement || document.body;
        if (cursor.parentNode !== layer) layer.append(cursor);
        cursor.style.left = position.x + 'px';
        cursor.style.top = position.y + 'px';
        if (gap > 0.43) armed = true;
        if (!press && armed && gap < 0.27) {
            press = { ...hit, last: hit, target: clickTarget(hit.element), scroll: scrollContainer(hit.element),
                scene: hit.element.matches('#mode-3d canvas, #gallery-3d canvas'), dragged: false };
            if (choices && !choices.contains(hit.element)) closeChoices();
            if (press.target.matches?.('input[type="range"]:enabled')) moveSlider(press.target, hit);
            if (mode === 'pan' || mode === 'zoom') press.surface = navigationSurface(hit.element);
            if (press.surface) press.scene = false;
            if (press.scene) {
                dispatch(press.element, 'pointerdown', hit, 1);
                dispatch(press.element, 'mousedown', hit, 1);
            }
        }
        cursor.classList.toggle('pinched', Boolean(press && gap <= 0.43));
        if (!press) {
            dispatch(hit.element, 'pointermove', hit, 0);
            return;
        }
        const down = press;
        if (Math.hypot(hit.x - down.x, hit.y - down.y) > 12) down.dragged = true;
        if (gap > 0.43) {
            press = null;
            if (down.scene) {
                dispatch(down.element, 'pointerup', hit, 0);
                dispatch(down.element, 'mouseup', hit, 0);
            }
            if (down.target.matches?.('input[type="range"]:enabled')) {
                down.target.dispatchEvent(new down.doc.defaultView.Event('change', { bubbles: true }));
                return;
            }
            if (!down.dragged && clickTarget(hit.element) === down.target && !down.target.matches(':disabled')) {
                down.target.focus?.({ preventScroll: true });
                if (down.target.tagName === 'SELECT') openChoices(down.target);
                else {
                    if (down.surface?.matches('#mode-3d canvas')) {
                        dispatch(down.element, 'pointerdown', hit, 1);
                        dispatch(down.element, 'pointerup', hit, 0);
                    }
                    dispatch(down.target, 'click', hit, 0);
                }
            }
        } else if (down.dragged) {
            if (down.surface) {
                if (navigationSurface(hit.element) !== down.surface) { reset(); return; }
                const dx = hit.x - down.last.x, dy = hit.y - down.last.y;
                const motion = mode === 'pan' ? { dx, dy, scale: 1 }
                    : { dx: 0, dy: 0, scale: Math.exp(-dy * 3 / hit.doc.documentElement.clientHeight) };
                moveSurface(down.surface, { ...motion, x: down.x, y: down.y });
            } else if (down.scene) {
                dispatch(down.element, 'pointermove', hit, 1);
                dispatch(down.element, 'mousemove', hit, 1);
            } else if (down.target.matches?.('input[type="range"]:enabled')) {
                moveSlider(down.target, hit);
            } else if (down.scroll) {
                down.scroll.scrollBy({ left: down.last.x - hit.x, top: down.last.y - hit.y, behavior: 'instant' });
            }
            down.last = hit;
        }
    }
    return { update, reset };
}
