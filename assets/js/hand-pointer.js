import { handKeyboard } from './hand-keyboard.js';
import { navigationSurface, moveSurface } from './hand-navigation.js';
import { defaultCalibration } from './hand-calibration.js';

function edge(value, size) {
    return Math.max(0, Math.min(size - 1, value));
}

export function handPoint(points, aspect, width, height, calibration = defaultCalibration) {
    if (![0, 4, 5, 8, 9, 12, 17].every(i => Number.isFinite(points?.[i]?.x) && Number.isFinite(points[i].y))) return null;
    const distance = (a, b) => Math.hypot((points[a].x - points[b].x) * aspect, points[a].y - points[b].y);
    const palm = Math.max(distance(5, 17), distance(0, 9) * 0.8);
    if (palm < 0.035) return null;
    // Measure finger travel from the index knuckle in palm widths. Keeping these
    // coordinates unclamped also lets a captured gesture continue at the screen edge.
    const knuckle = points[5], tip = points[8];
    const fingerX = x => (1 - calibration.centerX + (knuckle.x - x) * aspect / (1.25 * palm)) * width;
    const fingerY = y => (1 - calibration.centerY + ((y - knuckle.y) / palm + 0.55) / 0.92) * height;
    return { x: fingerX(tip.x), y: fingerY(tip.y),
        gripX: fingerX((points[4].x + points[12].x) / 2),
        gripY: fingerY((points[4].y + points[12].y) / 2),
        // Two-hand gestures use the physical distance between the hands.
        cameraX: (0.76 - tip.x) * width / 0.52, cameraY: (tip.y - 0.2) * height / 0.6,
        gap: distance(4, 8) / palm, middleGap: distance(4, 12) / palm,
        wrist: points[0] };
}

function inFrame(frame, x, y) {
    const rect = frame.getBoundingClientRect();
    return { x: (x - rect.left) * frame.offsetWidth / rect.width - frame.clientLeft,
        y: (y - rect.top) * frame.offsetHeight / rect.height - frame.clientTop };
}

function hitAt(x, y) {
    let doc = document;
    x = edge(x, innerWidth);
    y = edge(y, innerHeight);
    let element = doc.elementFromPoint(x, y);
    while (element?.tagName === 'IFRAME' && element.contentDocument) {
        ({ x, y } = inFrame(element, x, y));
        doc = element.contentDocument;
        element = doc.elementFromPoint(x, y);
    }
    return { doc, element, x, y };
}

function capturedPoint(doc, x, y) {
    const frames = [];
    for (let view = doc.defaultView; view && view !== window; view = view.parent) frames.push(view.frameElement);
    for (const frame of frames.reverse()) ({ x, y } = inFrame(frame, x, y));
    return { x, y };
}

const actionSelector = 'button, a[href], input, textarea, label, select, summary, [role="button"], .toggle-switch, .thumb';

// A single bad frame should neither move the pointer nor close or release a pinch.
// Match each short history by wrist position because detections can change order.
function filterFrames(points, history) {
    const available = history.slice();
    return points.map(point => {
        const distance = track => Math.hypot(point.wrist.x - track.last.wrist.x, point.wrist.y - track.last.wrist.y);
        available.sort((a, b) => distance(a) - distance(b));
        const track = available.length && distance(available[0]) < 0.20 ? available.shift() : null;
        const filtered = { ...point };
        if (track?.previous) {
            for (const key of ['x', 'y', 'gripX', 'gripY', 'cameraX', 'cameraY', 'gap', 'middleGap']) {
                const a = track.previous[key], b = track.last[key];
                filtered[key] = Math.max(Math.min(a, b), Math.min(Math.max(a, b), point[key]));
            }
        }
        return { previous: track?.last ?? point, last: point, filtered };
    });
}

function clickTarget(element) {
    return element?.closest(actionSelector) || element;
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

function dispatch(target, type, point, buttons, relatedTarget = null) {
    const view = target.ownerDocument.defaultView;
    if (!view) return;
    const pointer = type.startsWith('pointer');
    const EventType = pointer ? view.PointerEvent : view.MouseEvent;
    target.dispatchEvent(new EventType(type, {
        view, bubbles: !type.endsWith('enter') && !type.endsWith('leave'), cancelable: true,
        relatedTarget, detail: type === 'click' ? 1 : 0, clientX: point.x, clientY: point.y,
        button: 0, buttons, pointerType: 'pen', pointerId: 9271, isPrimary: true,
    }));
}

export function createHandPointer() {
    const cursor = document.createElement('div');
    cursor.className = 'hand-cursor';
    cursor.setAttribute('aria-hidden', 'true');
    const tooltip = document.createElement('span');
    tooltip.className = 'hand-tooltip';
    cursor.append(tooltip);
    let hover = null, buttonPinch = null;
    const styled = new WeakSet([document]);
    let position, lastPointTime, press, choices, pair, grip, wrist, armed = false, middleArmed = false;
    let history = [], lastSeen = 0, missedFrame = false;

    function setHover(next) {
        const previous = hover;
        hover = next;
        if (next && !styled.has(next.doc)) {
            const url = new URL('../css/hand-controls.css', import.meta.url).href;
            if (![...next.doc.styleSheets].some(sheet => sheet.href === url)) {
                const link = next.doc.createElement('link');
                link.rel = 'stylesheet';
                link.href = url;
                next.doc.head?.append(link);
            }
            styled.add(next.doc);
        }
        if (previous?.target === next?.target) return;
        function boundary(from, to, entering) {
            const target = from.target;
            const related = to?.doc === from.doc ? to.target : null;
            const ancestors = [];
            for (let node = target; node && !node.contains(related); node = node.parentElement) ancestors.push(node);
            if (entering) ancestors.reverse();
            for (const prefix of ['pointer', 'mouse']) {
                dispatch(target, prefix + (entering ? 'over' : 'out'), from, 0, related);
                for (const node of ancestors) dispatch(node, prefix + (entering ? 'enter' : 'leave'), from, 0, related);
            }
            target.toggleAttribute('data-hand-hover', entering && target.matches(actionSelector) && !target.matches(':disabled'));
        }
        if (previous) boundary(previous, next, false);
        if (next) boundary(next, previous, true);
        const target = next?.target;
        tooltip.textContent = target?.getAttribute('title') ||
            (target && !target.textContent.trim() && target.getAttribute('aria-label')) || '';
    }

    function closeChoices() {
        choices?.remove();
        choices = null;
    }

    function showPopup(element) {
        choices = element;
        const doc = element.ownerDocument;
        choices.setAttribute('popover', 'auto');
        (doc.querySelector('dialog:modal') || doc.fullscreenElement || doc.body).append(choices);
        choices.showPopover?.();
    }

    // A camera gesture cannot open the operating system's native select popup.
    function openChoices(select) {
        const doc = select.ownerDocument;
        const rect = select.getBoundingClientRect();
        choices = doc.createElement('div');
        choices.className = 'hand-choices';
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
        showPopup(choices);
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

    function reset(keepPopup = false) {
        if (!keepPopup) closeChoices();
        if (press?.pointerDrag && press.doc.defaultView) {
            // Cancel the site's tap recognizer and release the scene's drag listeners.
            dispatch(press.element, 'pointercancel', press.last, 0);
            dispatch(press.doc.documentElement, 'pointerup', press.last, 0);
            dispatch(press.element, 'mouseup', press.last, 0);
        }
        setHover(null);
        buttonPinch = null;
        cursor.remove();
        cursor.classList.remove('two-hands', 'transforming', 'pinched', 'paging');
        pair = grip = null;
        history = [];
        missedFrame = false;
        press = position = wrist = null;
        armed = middleArmed = false;
    }

    function transform(gesture, x, y, span, zoomThreshold) {
        const local = capturedPoint(gesture.surface.ownerDocument, x, y);
        let dx = local.x - gesture.x, dy = local.y - gesture.y, scale = span / gesture.span;
        if (Math.hypot(dx, dy) < 5) dx = dy = 0;
        if (dx || dy || !cursor.classList.contains('transforming')) showCursor(x, y);
        cursor.classList.add('transforming', 'pinched');
        scale = Math.abs(Math.log(scale)) < zoomThreshold ? 1 : scale ** 0.65;
        if (dx || dy || scale !== 1) {
            moveSurface(gesture.surface, { x: gesture.x, y: gesture.y, dx, dy, scale });
            gesture.x += dx;
            gesture.y += dy;
            if (scale !== 1) gesture.span = span;
        }
    }

    function updatePair(a, b, pinchClosed, pinchOpen) {
        const x = (a.cameraX + b.cameraX) / 2, y = (a.cameraY + b.cameraY) / 2;
        const span = Math.hypot(a.cameraX - b.cameraX, a.cameraY - b.cameraY);
        if (!pair) {
            if (!armed || a.gap >= pinchClosed || b.gap >= pinchClosed || span < 36) return false;
            const hit = hitAt(x, y);
            const surface = navigationSurface(hit.element);
            if (!surface) return false;
            reset(); // Cancel a pending one-hand click before transferring the drag.
            pair = { surface, ...capturedPoint(hit.doc, x, y), span };
        }
        if (a.gap > pinchOpen || b.gap > pinchOpen || span < 36 || !pair.surface.isConnected) {
            reset();
            return true;
        }
        cursor.classList.add('two-hands');
        transform(pair, x, y, span, 0.035);
        return true;
    }

    function showCursor(x, y) {
        const topChoice = choices?.ownerDocument === document && choices.matches(':popover-open');
        const layer = (topChoice && choices) || document.querySelector('.hand-tutorial:modal') ||
            document.querySelector('dialog:modal') || document.fullscreenElement || document.body;
        if (cursor.parentNode !== layer) layer.append(cursor);
        cursor.style.left = edge(x, innerWidth) + 'px';
        cursor.style.top = edge(y, innerHeight) + 'px';
        tooltip.classList.toggle('align-left', x > innerWidth / 2);
        tooltip.classList.toggle('above', y > innerHeight - 60);
    }

    function update(hands, aspect, calibration = defaultCalibration) {
        const now = performance.now();
        const measured = hands.map(hand => handPoint(hand, aspect, innerWidth, innerHeight, calibration)).filter(Boolean);
        if (!measured.length) {
            missedFrame = true;
            if (now - lastSeen > 220) reset(true);
            return;
        }
        if (missedFrame) {
            // Resume a short dropout only if the same pinch is still visibly held.
            // Seeing an open hand after a gap must never dispatch a release click.
            if (now - lastSeen > 220 || pair || (buttonPinch && !press) ||
                (press && (measured.length !== 1 || measured[0].gap >= calibration.closed)) ||
                (grip && (measured.length !== 1 || measured[0].middleGap >= defaultCalibration.closed))) reset(true);
            history = [];
            missedFrame = false;
        }
        if (wrist && !measured.some(p => Math.hypot(p.wrist.x - wrist.x, p.wrist.y - wrist.y) < 0.20)) reset(true);
        lastSeen = now;
        history = filterFrames(measured, history);
        const points = history.map(track => track.filtered);
        const { closed: pinchClosed, open: pinchOpen } = calibration;
        if (!grip && points.length === 2 && updatePair(points[0], points[1], pinchClosed, pinchOpen)) return;
        if (pair) reset();
        // MediaPipe can reorder detections. A resting second hand should not steal the pointer.
        if (points.length === 2 && wrist) {
            const distance = p => Math.hypot(p.wrist.x - wrist.x, p.wrist.y - wrist.y);
            if (distance(points[1]) < distance(points[0])) points.reverse();
        }
        let { x, y } = points[0];
        const { gap, middleGap, gripX, gripY } = points[0];
        wrist = points[0].wrist;
        // Anchor on the thumb/middle grip so curling the index finger only zooms.
        // A minimum span keeps small landmark errors from jumping the scale near contact.
        const span = Math.max(0.28, gap);
        if (grip) {
            if (middleGap > defaultCalibration.open || !grip.surface.isConnected) reset(true);
            else transform(grip, gripX + grip.offsetX, gripY + grip.offsetY, span, 0.07);
            return;
        }
        // Curling the index finger can move its tip a button-height before contact.
        // Capture the last displayed aim as soon as the thumb and index start closing.
        if (!press && !buttonPinch && armed && hover?.target.matches(actionSelector) &&
            (hover.openGap - gap > 0.045 || gap < pinchClosed)) {
            buttonPinch = { x: position.x, y: position.y, target: hover.target, minGap: gap,
                progressedAt: now, tipX: x, tipY: y };
        }
        if (buttonPinch) {
            const lock = buttonPinch;
            if (!press?.dragged && clickTarget(hitAt(lock.x, lock.y).element) !== lock.target) {
                reset(true);
                return;
            }
            const closingFurther = gap < lock.minGap - 0.025;
            if (closingFurther) {
                lock.minGap = gap;
                lock.progressedAt = now;
            }
            if (!press && gap >= pinchClosed && (gap > lock.minGap + 0.1 || now - lock.progressedAt > 350)) {
                // An unfinished pinch should let go when the user resumes pointing.
                buttonPinch = null;
                hover.openGap = gap;
            } else {
                if (!press || (!press.dragged && closingFurther)) {
                    lock.tipX = x;
                    lock.tipY = y;
                }
                const dx = x - lock.tipX, dy = y - lock.tipY;
                const dragging = press && (press.dragged || (gap <= pinchClosed && Math.hypot(dx, dy) > 22));
                x = dragging ? lock.x + dx : lock.x;
                y = dragging ? lock.y + dy : lock.y;
            }
        }
        if (!position) position = { x, y };
        else {
            const dx = x - position.x, dy = y - position.y;
            const travel = Math.hypot(dx, dy);
            const baseRadius = Math.min(8, Math.max(3, Math.min(innerWidth, innerHeight) * 0.006));
            const jitterRadius = Math.min(14, Math.max(baseRadius, Math.hypot(calibration.noiseX * innerWidth, calibration.noiseY * innerHeight)));
            if (travel > jitterRadius) {
                // Settle gently onto a target at any webcam FPS. Large sweeps catch up faster.
                const responseMs = travel < jitterRadius * 5 ? 100 : 45;
                const gain = -Math.expm1(-(now - lastPointTime) / responseMs);
                position.x += dx * gain;
                position.y += dy * gain;
            }
        }
        lastPointTime = now;
        const hit = hitAt(position.x, position.y);
        if (!hit.element || (press && !press.element.isConnected)) { reset(); return; }
        showCursor(position.x, position.y);
        if (middleGap > 0.48) middleArmed = true;
        if (gap > pinchOpen) armed = true;
        if (!press && !buttonPinch && middleArmed && middleGap < defaultCalibration.closed && gap > pinchOpen) {
            const surface = navigationSurface(hit.element);
            if (surface) {
                grip = { surface, ...capturedPoint(hit.doc, position.x, position.y), span,
                    offsetX: position.x - gripX, offsetY: position.y - gripY };
                setHover(null);
                closeChoices();
                transform(grip, position.x, position.y, span, 0.07);
                return;
            }
        }
        if (!press && armed && gap < pinchClosed) {
            const origin = capturedPoint(hit.doc, position.x, position.y);
            press = { ...hit, ...origin, last: origin, target: clickTarget(hit.element), scroll: scrollContainer(hit.element),
                pointerDrag: Boolean(hit.element.closest('#mode-3d canvas, #gallery-3d canvas, .vlm-crop-box, .vlm-resize-handle') ||
                    (!clickTarget(hit.element).matches(actionSelector) && hit.element.closest('.vlm-header, .leaflet-container'))), dragged: false };
            setHover({ ...hit, target: press.target });
            if (choices && !choices.contains(hit.element)) closeChoices();
            if (press.target.matches?.('input[type="range"]:enabled')) moveSlider(press.target, hit);
            press.surface = hit.element.closest('.input-overlay, #viewport, #gear-preview');
            if (!press.target.matches(actionSelector) && !hit.element.closest('#gear-preview')) {
                press.aboutCard = hit.element.closest('#about-page.about-3d > .about-plane:not([inert])');
            }
            if (press.aboutCard || (press.surface?.matches('.input-overlay') && !press.surface.parentElement.isZoomed?.())) {
                const width = (press.aboutCard || press.surface).clientWidth;
                press.pageDistance = Math.max(28, Math.min(60, width * 0.08));
            }
            if (press.surface) press.pointerDrag = false;
            if (press.pointerDrag) {
                dispatch(press.element, 'pointerdown', hit, 1);
                dispatch(press.element, 'mousedown', hit, 1);
            }
        }
        const released = gap > pinchOpen;
        cursor.classList.toggle('pinched', Boolean(press && !released));
        if (!press) {
            const target = clickTarget(hit.element);
            const openGap = target === hover?.target ? Math.max(hover.openGap ?? gap, gap) : gap;
            setHover({ ...hit, target, openGap });
            dispatch(hit.element, 'pointermove', hit, 0);
            dispatch(hit.element, 'mousemove', hit, 0);
            return;
        }
        const down = press;
        const local = capturedPoint(down.doc, position.x, position.y);
        const travel = Math.hypot(local.x - down.x, local.y - down.y);
        const slop = down.target.matches(actionSelector) ? 22 : 12;
        if (!released && travel > slop) down.dragged = true;
        // A vertical pinch drag scrolls the text inside a long About section.
        if (down.aboutCard && down.pageDistance && !down.pageTurn && !released &&
            Math.abs(local.y - down.y) > Math.max(slop, Math.abs(local.x - down.x))) down.pageDistance = 0;
        if (down.pageDistance && down.dragged) {
            // Decide while the fingers are together. The fingertip often springs back
            // across the photo as the hand opens, even after a clear swipe.
            if (gap <= pinchClosed) {
                const dx = local.x - down.x, dy = local.y - down.y;
                const direction = Math.sign(dx);
                const threshold = direction === down.pageTurn ? down.pageDistance * 0.55 : down.pageDistance;
                const turn = Math.abs(dx) >= threshold && Math.abs(dx) > Math.abs(dy) * 1.4 ? direction : 0;
                if (turn !== down.pageTurn) {
                    down.pageTurn = turn;
                    cursor.classList.toggle('paging', Boolean(turn));
                    const item = down.aboutCard ? 'Section' : 'Photo';
                    tooltip.textContent = turn ? `Release For ${turn < 0 ? 'Next' : 'Previous'} ${item}` : '';
                }
            }
            if (released) {
                press = null;
                buttonPinch = null;
                cursor.classList.remove('paging');
                tooltip.textContent = '';
                if (down.aboutCard) {
                    if (down.pageTurn && down.aboutCard.matches('#about-page.about-3d > .about-plane:not([inert])')) {
                        down.doc.getElementById(down.pageTurn < 0 ? 'about-next' : 'about-previous')?.click();
                    }
                } else if (!down.surface.parentElement.isZoomed?.()) {
                    const app = down.doc.defaultView?.galleryApp;
                    if (down.pageTurn < 0) app?.next();
                    if (down.pageTurn > 0) app?.prev();
                }
            }
            return;
        }
        if (released) {
            press = null;
            buttonPinch = null;
            if (down.pointerDrag) {
                const end = !down.dragged && travel <= slop ? down : local;
                dispatch(down.element, 'pointerup', end, 0);
                dispatch(down.element, 'mouseup', end, 0);
            }
            if (down.target.matches?.('input[type="range"]:enabled')) {
                down.target.dispatchEvent(new down.doc.defaultView.Event('change', { bubbles: true }));
                return;
            }
            const underPointer = clickTarget(hit.element);
            const originTarget = hover && clickTarget(down.doc.elementFromPoint(hover.x, hover.y));
            // Latch an outlined control through the opening frame as well as the closing frame.
            const nearbyRelease = originTarget === down.target && hit.doc === down.doc &&
                (travel <= slop || down.target.matches(actionSelector));
            if (!down.dragged && (underPointer === down.target || nearbyRelease) && !down.target.matches(':disabled')) {
                down.target.focus?.({ preventScroll: true });
                if (down.target.tagName === 'SELECT') openChoices(down.target);
                else if (down.target.matches('textarea, input:not([type]), input:is([type="text"], [type="number"], [type="password"], [type="email"], [type="search"], [type="tel"], [type="url"])') && !down.target.readOnly) {
                    showPopup(handKeyboard(down.target, closeChoices));
                } else if (down.target.matches('#collections a.nav-card[href]') && down.doc.defaultView.handleNav) {
                    down.doc.defaultView.handleNav(down.target.getAttribute('href'), true, true);
                } else dispatch(down.target, 'click', hit, 0);
            }
        } else if (down.dragged) {
            if (down.surface) {
                const dx = local.x - down.last.x, dy = local.y - down.last.y;
                moveSurface(down.surface, { dx, dy, scale: 1, x: down.x, y: down.y });
            } else if (down.pointerDrag) {
                dispatch(down.element, 'pointermove', local, 1);
                dispatch(down.element, 'mousemove', local, 1);
            } else if (down.target.matches?.('input[type="range"]:enabled')) {
                moveSlider(down.target, local);
            } else if (down.scroll) {
                down.scroll.scrollBy({ left: down.last.x - local.x, top: down.last.y - local.y, behavior: 'instant' });
            }
            down.last = local;
        }
    }
    return { update, reset };
}
