import { handKeyboard } from './hand-keyboard.js';
import { navigationSurface, moveSurface, handZoomScale } from './hand-navigation.js';
import { defaultCalibration } from './hand-calibration.js';
import { createHandSwipe } from './hand-swipe.js';

function edge(value, size) {
    return Math.max(0, Math.min(size - 1, value));
}

// Compare fingertip reach with the length of the bent finger, independent of
// camera distance and hand orientation. A pointing finger or pinch alone is
// insufficient evidence of a whole-hand change.
function handCurl(points, aspect, palm) {
    const length = (a, b) => Math.hypot((a.x - b.x) * aspect, a.y - b.y, ((a.z ?? 0) - (b.z ?? 0)) * aspect);
    const reaches = [5, 9, 13, 17].map(base => {
        const joints = points.slice(base, base + 4);
        if (joints.length !== 4 || !joints.every(p => p && Number.isFinite(p.x) && Number.isFinite(p.y))) return NaN;
        const [mcp, pip, dip, tip] = joints;
        const arc = length(mcp, pip) + length(pip, dip) + length(dip, tip);
        return arc > palm * 0.25 ? length(mcp, tip) / arc : NaN;
    });
    const [index, ...outer] = reaches;
    if (!reaches.every(Number.isFinite)) return null;
    const median = outer.sort((a, b) => a - b)[1];
    const closure = reach => Math.max(0, Math.min(1, (0.94 - reach) / 0.5));
    const indexCurl = closure(index), outerCurl = closure(median);
    if (outerCurl === 0 && indexCurl <= 0.5) return 0;
    // An extended index with folded neighbours is a pointing pose.
    if (Math.abs(indexCurl - outerCurl) > 0.32 || (indexCurl < 0.1 && outerCurl > 0.16)) return null;
    // The index confirms the pose. Its movement alone must not zoom during a pinch.
    return outerCurl;
}

export function handPoint(points, aspect, width, height, calibration = defaultCalibration) {
    if (![0, 4, 5, 8, 9, 12, 17].every(i => Number.isFinite(points?.[i]?.x) && Number.isFinite(points[i].y))) return null;
    const distance = (a, b) => Math.hypot((points[a].x - points[b].x) * aspect, points[a].y - points[b].y);
    const palm = Math.max(distance(5, 17), distance(0, 9) * 0.8);
    if (palm < 0.028) return null;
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
        // A tucked middle fingertip often overlaps the resting thumb in projection.
        middleReach: distance(9, 12) / palm,
        middleDepth: Math.abs((points[4].z ?? 0) - (points[12].z ?? 0)) * aspect / palm,
        curl: handCurl(points, aspect, palm), wrist: points[0] };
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

const actionSelector = 'button, a[href], input, textarea, label, select, summary, [role="button"], [role="tab"], [onclick], .toggle-switch, .thumb';
const sceneSelector = '#mode-3d canvas, #gallery-3d canvas';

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
            const curls = [track.previous.curl, track.last.curl, point.curl];
            if (curls.every(Number.isFinite)) filtered.curl = curls.sort((a, b) => a - b)[1];
            filtered.wrist = {};
            for (const axis of ['x', 'y']) {
                const a = track.previous.wrist[axis], b = track.last.wrist[axis];
                filtered.wrist[axis] = Math.max(Math.min(a, b), Math.min(Math.max(a, b), point.wrist[axis]));
            }
            for (const key of ['x', 'y', 'gripX', 'gripY', 'cameraX', 'cameraY', 'gap', 'middleGap', 'middleReach', 'middleDepth']) {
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

// Enlarge the hand-only hit area using the visible pixels around a near miss.
// Leave gaps between competing controls available for cancelling a selection.
const assistOffsets = [[0, -14], [14, 0], [0, 14], [-14, 0], [-10, -10], [10, -10], [10, 10], [-10, 10]];
function nearbyControl(hit, position) {
    let candidate = null;
    for (const [dx, dy] of assistOffsets) {
        const x = position.x + dx, y = position.y + dy;
        const sample = hitAt(x, y);
        const target = sample.element?.closest(actionSelector);
        if (sample.doc !== hit.doc || !target || target.matches(':disabled, [aria-disabled="true"], input[type="range"]')) continue;
        if (candidate && target !== candidate.target) return null;
        candidate ??= { target, hit: sample, x, y };
    }
    return candidate;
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
    let hover = null, buttonPinch = null, adjacentAim = null;
    const styled = new WeakSet([document]);
    let position, lastPointTime, press, choices, pair, grip, wrist, armed = false, middleArmed = false;
    let history = [], lastSeen = 0, missedFrame = false, steeringOrigin = null;
    let dwell = null, lastSelection = null, waitForNewAim = false;
    const swipe = createHandSwipe();
    let zoomAim = null, lastAssistCheck = -Infinity;
    let panSince = null, gesturesAfter = 0;

    function cancelDwell() {
        dwell = null;
        cursor.classList.remove('dwelling');
    }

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
        const target = next?.target;
        // Resolve again while hovering: a changing control or camera hot spot
        // can have a new label without changing its DOM element.
        const title = target?.closest('[title]')?.getAttribute('title') ||
            (target && !target.textContent.trim() && target.getAttribute('aria-label')) || '';
        if (tooltip.textContent !== title) tooltip.textContent = title;
        if (previous?.target === target) {
            if (next) next.scroll = previous?.scroll;
            return;
        }
        adjacentAim = null;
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
    }

    function keepButtonHover(x, y, now) {
        const target = hover?.target;
        if (!target?.matches(actionSelector) || target.matches(':disabled, [aria-disabled="true"], input[type="range"]') ||
            !target.isConnected) return false;
        const rect = target.getBoundingClientRect();
        const local = capturedPoint(hover.doc, x, y);
        const outside = Math.hypot(Math.max(rect.left - local.x, local.x - rect.right, 0),
            Math.max(rect.top - local.y, local.y - rect.bottom, 0));
        // Follow the finger normally inside the button. At its edge, keep the
        // last valid cursor position through a small overshoot.
        if (outside > 26) {
            // Ignore a short excursion while a large button is being acquired.
            if (outside < 54 && dwell?.target === target && !hitAt(x, y).element?.closest(actionSelector)) {
                adjacentAim ??= { target: null, since: now };
                if (now - adjacentAim.since < 120) {
                    dwell.since += now - lastPointTime;
                    return true;
                }
            }
            adjacentAim = null;
            return false;
        }
        const aimed = clickTarget(hitAt(x, y).element);
        if (aimed === target || clickTarget(hitAt(position.x, position.y).element) !== target) {
            adjacentAim = null;
            return false;
        }
        if (aimed?.matches(actionSelector) && !aimed.matches(':disabled, [aria-disabled="true"]')) {
            // Neighbouring controls can be closer together than the margin.
            // Steady aim on the neighbour transfers hover, even on a small key.
            if (adjacentAim?.target !== aimed) adjacentAim = { target: aimed, since: now };
            if (dwell?.target === target) dwell.since += now - lastPointTime;
            return now - adjacentAim.since < 160;
        }
        adjacentAim = null;
        return true;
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

    function pointerDown(hit) {
        dispatch(hit.element, 'pointerdown', hit, 1);
        dispatch(hit.element, 'mousedown', hit, 1);
    }

    function activate(hit, target) {
        if (!target.isConnected || target.matches(':disabled, [aria-disabled="true"]')) return;
        cancelDwell();
        lastSelection = { target, x: position.x, y: position.y };
        if (choices && !choices.contains(target)) closeChoices();
        target.focus?.({ preventScroll: true });
        if (target.tagName === 'SELECT') openChoices(target);
        else if (target.matches('textarea, input:not([type]), input:is([type="text"], [type="number"], [type="password"], [type="email"], [type="search"], [type="tel"], [type="url"])') && !target.readOnly) {
            showPopup(handKeyboard(target, closeChoices));
        } else if (target.matches('input[type="range"]')) {
            moveSlider(target, hit);
            target.dispatchEvent(new hit.doc.defaultView.Event('change', { bubbles: true }));
        } else if (target.matches('#collections a.nav-card[href]') && hit.doc.defaultView.handleNav) {
            hit.doc.defaultView.handleNav(target.getAttribute('href'), true, true);
        } else if (target.matches('a[href]:not([download])')) {
            const href = target.getAttribute('href');
            const url = new URL(href, target.baseURI);
            if (url.origin === location.origin && !href.startsWith('#') && /(?:\/|\.html)$/i.test(url.pathname)) {
                // A standalone portfolio page creates a new tracker. Carry the
                // visitor's opt-in on this hand-activated navigation only.
                url.searchParams.set('hands', '1');
                const originalTarget = target.getAttribute('target');
                target.setAttribute('href', url.href);
                if (originalTarget === '_blank') target.setAttribute('target', '_self');
                try { dispatch(target, 'click', hit, 0); }
                finally {
                    target.setAttribute('href', href);
                    if (originalTarget === '_blank') target.setAttribute('target', originalTarget);
                }
            } else dispatch(target, 'click', hit, 0);
        } else dispatch(target, 'click', hit, 0);
    }

    function pointToSelect(hit, target, now) {
        const scene = target.matches(sceneSelector);
        const zone = target.dataset.cameraZone;
        const { x, y } = position;
        if (lastSelection && Math.hypot(x - lastSelection.x, y - lastSelection.y) > 22 &&
            (target !== lastSelection.target || scene || target.matches('input[type="range"]'))) lastSelection = null;
        if (lastSelection || target.matches(':disabled, [aria-disabled="true"]')) {
            cancelDwell();
            return;
        }
        // Keep earned dwell time during an unfinished pinch. Small changes in
        // thumb position while pointing can otherwise keep restarting the ring.
        if (buttonPinch) {
            if (dwell?.target === target) dwell.pausedAt ??= now;
            return;
        }
        if (dwell?.pausedAt !== undefined) {
            dwell.since += now - dwell.pausedAt;
            delete dwell.pausedAt;
        }
        if (!target.matches(actionSelector) && !scene) {
            const scroll = hover.scroll ??= scrollContainer(target);
            if (scroll && scroll.scrollHeight > scroll.clientHeight + 1) {
                const viewport = hit.doc.documentElement.clientHeight;
                const rect = scroll.getBoundingClientRect();
                const top = Math.max(0, rect.top);
                const bottom = scroll === hit.doc.scrollingElement ? viewport : Math.min(viewport, rect.bottom);
                const band = Math.min(36, (bottom - top) / 6);
                const atSide = hit.x <= Math.max(0, rect.left) + 24 ||
                    hit.x >= Math.min(hit.doc.documentElement.clientWidth, rect.right) - 24;
                const direction = hit.y < top + band && scroll.scrollTop > 0 ? -1 :
                    hit.y > bottom - band && scroll.scrollTop + scroll.clientHeight < scroll.scrollHeight - 1 ? 1 : 0;
                if (atSide && direction) {
                    if (dwell?.target !== scroll || dwell.direction !== direction) {
                        cursor.classList.remove('dwelling');
                        dwell = { target: scroll, direction, since: now, last: now };
                    }
                    tooltip.textContent = direction > 0 ? 'Scroll Down' : 'Scroll Up';
                    if (now - dwell.since >= 600) scroll.scrollBy({ top: direction * Math.min(75, now - dwell.last) * 0.45, behavior: 'instant' });
                    dwell.last = now;
                    return;
                }
            }
            cancelDwell();
            return;
        }
        if (target.matches('#mode-3d canvas') && !zone && target.style.cursor !== 'pointer') {
            cancelDwell();
            return;
        }
        if (!dwell || dwell.target !== target || dwell.zone !== zone ||
            (scene && !zone && Math.hypot(x - dwell.x, y - dwell.y) > 22)) {
            dwell = { target, zone, x, y, since: now };
        }
        const fraction = Math.min(1, (now - dwell.since) / 1000);
        cursor.style.setProperty('--hand-dwell', fraction + 'turn');
        cursor.classList.add('dwelling');
        if (fraction < 1) return;
        if (scene) {
            pointerDown(hit);
            dispatch(hit.element, 'pointerup', hit, 0);
            dispatch(hit.element, 'mouseup', hit, 0);
        }
        activate(hit, target);
    }

    function cancelPress() {
        if (press?.pointerDrag && !press.deferredDown && press.doc.defaultView) {
            // Cancel the site's tap recognizer and release the scene's drag listeners.
            dispatch(press.element, 'pointercancel', press.last, 0);
            dispatch(press.doc.documentElement, 'pointerup', press.last, 0);
            dispatch(press.element, 'mouseup', press.last, 0);
        }
        press = buttonPinch = null;
        cursor.classList.remove('pinched');
    }

    function reset(keepPopup = false, requireMovement = false) {
        waitForNewAim = requireMovement;
        swipe.reset();
        cancelDwell();
        lastSelection = null;
        if (!keepPopup) steeringOrigin = null;
        if (!keepPopup) closeChoices();
        cancelPress();
        setHover(null);
        cursor.remove();
        cursor.classList.remove('two-hands', 'transforming', 'pinched');
        pair = grip = zoomAim = null;
        panSince = null;
        history = [];
        missedFrame = false;
        position = wrist = null;
        armed = middleArmed = false;
    }

    function transform(gesture, x, y, span, zoomThreshold) {
        cancelDwell();
        const local = capturedPoint(gesture.surface.ownerDocument, x, y);
        let dx = local.x - gesture.x, dy = local.y - gesture.y, scale = span / gesture.span;
        if (Math.hypot(dx, dy) < (gesture === grip ? 2 : 5)) dx = dy = 0;
        showCursor(x, y);
        cursor.classList.add('transforming', 'pinched');
        if (Math.abs(Math.log(scale)) < zoomThreshold) scale = 1;
        if (dx || dy || scale !== 1) {
            moveSurface(gesture.surface, { x: gesture.x, y: gesture.y, dx, dy, scale });
            gesture.x += dx;
            gesture.y += dy;
            if (scale !== 1) gesture.span = span;
        }
    }

    function updatePoseZoom(track, x, y, now) {
        const curl = track.filtered.curl;
        if (curl === null) {
            zoomAim = null;
            return false;
        }

        const aim = position ?? { x, y };
        const { element } = hitAt(aim.x, aim.y);
        const control = element?.closest(actionSelector);
        const surface = (!control || control.matches('.thumb, .nav-card')) && navigationSurface(element);
        if (!surface) { zoomAim = null; return false; }

        // Start from a sustained open hand. A fist seen on its own or just
        // after a pan must never become a request for maximum zoom.
        let anchor = zoomAim;
        if (element.dataset.cameraZone) {
            zoomAim = null;
            return false;
        }
        if (anchor?.surface !== surface) {
            zoomAim = null;
            // A closed hand can resume an enlarged photo at its current scale.
            // Opening it then zooms back out without enlarging the 3D scene.
            const resume = curl >= 0.95 && surface.matches('.input-overlay') && surface.parentElement?.isZoomed?.();
            if (!resume && curl > 0.10) return false;
            const level = resume ? handZoomScale(curl) : 1;
            anchor = { surface, ...aim, level, rendered: level, target: resume ? curl : 0,
                seen: now, opened: now, active: Boolean(resume) };
            zoomAim = anchor;
            if (resume) {
                cancelDwell();
                return true;
            }
        }
        const elapsed = Math.min(now - anchor.seen, 50);
        anchor.seen = now;
        if (!anchor.active) {
            if (curl < 0.2) {
                anchor.closing = null;
                anchor.x = aim.x;
                anchor.y = aim.y;
                return false;
            }
            if (now - anchor.opened < 90) { zoomAim = null; return false; }
            anchor.closing ??= now;
            if (now - anchor.closing < 120) {
                cancelDwell();
                return true;
            }
        }
        if (Math.abs(curl - anchor.target) >= 0.035 || curl === 0 || curl === 1) anchor.target = curl;
        const targetLevel = handZoomScale(anchor.target);
        if (!anchor.active) {
            reset(true); // Cancel a pending pinch or dwell before capturing the image.
            wrist = track.last.wrist;
            zoomAim = anchor;
            anchor.active = true;
        }
        // Follow a linear target, limiting sudden changes to 12% per 50 ms.
        const maxRatio = 1.12 ** (elapsed / 50);
        const next = Math.min(anchor.level * maxRatio, Math.max(anchor.level / maxRatio, targetLevel));
        if (next !== anchor.level) {
            const local = capturedPoint(surface.ownerDocument, anchor.x, anchor.y);
            // A lens or camera can reach its limit before the hand fully closes.
            // Use the zoom actually rendered so reopening returns to the original view.
            anchor.rendered *= moveSurface(surface, { ...local, dx: 0, dy: 0, scale: next / anchor.rendered });
            anchor.level = next;
        }
        position = { x: anchor.x, y: anchor.y };
        lastPointTime = now;
        showCursor(anchor.x, anchor.y);
        if (anchor.level === 1 && anchor.target === 0) zoomAim = null;
        return true;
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

    function update(hands, aspect, calibration = defaultCalibration, cursorOrigin, advanced = false) {
        const now = performance.now();
        const measured = hands.map(hand => handPoint(hand, aspect, innerWidth, innerHeight, calibration)).filter(Boolean);
        if (measured.length !== 1) {
            zoomAim = null;
            panSince = null;
        }
        if (!measured.length) {
            swipe.update(null);
            missedFrame = true;
            // Pause briefly through detection flicker, but never leave a drag held.
            if (now - lastSeen > (press || grip || pair ? 220 : 450)) reset(true);
            if (now - lastSeen > 1200) steeringOrigin = null;
            return;
        }
        if (missedFrame) {
            // A missed frame pauses the countdown. Only time spent on the
            // same visible control with a tracked hand counts toward selection.
            if (dwell && dwell.pausedAt === undefined) dwell.since += now - lastSeen;
            // Resume a short dropout only if the same pinch is still visibly held.
            // Seeing an open hand after a gap must never dispatch a release click.
            lastPointTime = now;
            gesturesAfter = now + 180;
            if (now - lastSeen > 450 || pair || (buttonPinch && !press) ||
                (press && (measured.length !== 1 || measured[0].gap >= calibration.closed)) ||
                (grip && (measured.length !== 1 || measured[0].middleGap >= calibration.closed))) reset(true);
            missedFrame = false;
        }
        if (wrist && !measured.some(p => Math.hypot(p.wrist.x - wrist.x, p.wrist.y - wrist.y) < 0.20)) reset(true);
        lastSeen = now;
        history = filterFrames(measured, history);
        const points = history.map(track => track.filtered);
        const { closed: pinchClosed, open: pinchOpen } = calibration;
        if (!advanced || hands.length !== 1 || press || grip || pair || choices || measured[0].gap <= pinchClosed || measured[0].middleGap <= pinchClosed) swipe.update(null);
        else {
            const source = hover?.element?.closest('.input-overlay, #about-page.about-3d > .about-plane:not([inert]), #gallery-3d canvas, .camera-inspecting #mode-3d canvas');
            const surface = source && !hover.element.closest(actionSelector + ', #gear-preview') && !source.parentElement?.isZoomed?.() ? source : null;
            const turn = swipe.update(hands[0], aspect, surface, now);
            if (turn?.surface.isConnected && turn.surface.getClientRects().length && !turn.surface.closest('[inert], [hidden]') && !turn.surface.parentElement?.isZoomed?.()) {
                const doc = turn.surface.ownerDocument;
                if (turn.surface.matches('.about-plane')) doc.getElementById(turn.next ? 'about-next' : 'about-previous')?.click();
                else if (turn.surface.matches('#mode-3d canvas')) turn.surface.dispatchEvent(new doc.defaultView.CustomEvent('portfolio-hand-swipe', { detail: turn.next ? 1 : -1 }));
                else if (turn.next) doc.defaultView.galleryApp?.next();
                else doc.defaultView.galleryApp?.prev();
                cancelDwell();
                buttonPinch = null;
                return;
            }
        }
        if (advanced && !grip && points.length === 2 && updatePair(points[0], points[1], pinchClosed, pinchOpen)) return;
        if (pair) reset();
        // MediaPipe can reorder detections. A resting second hand should not steal the pointer.
        if (points.length === 2 && wrist) {
            const distance = p => Math.hypot(p.wrist.x - wrist.x, p.wrist.y - wrist.y);
            if (distance(points[1]) < distance(points[0])) points.reverse();
        }
        let { x, y } = points[0];
        const { gap, middleGap } = points[0];
        let { gripX, gripY } = points[0];
        wrist = points[0].wrist;
        if (cursorOrigin) steeringOrigin = cursorOrigin;
        else if (!steeringOrigin) {
            // Let visitors find the centered cursor before selecting anything.
            if (!advanced) lastSelection = { target: null, x: innerWidth / 2, y: innerHeight / 2 };
            // A straight index can project beyond the viewport on first sight.
            // Start that axis at center, keeping a personal calibration intact.
            const centerOutside = (value, extent) => calibration === defaultCalibration && (value < 0 || value > extent) ? 0.5 - value / extent : 0;
            steeringOrigin = { x: wrist.x, y: wrist.y, offsetX: centerOutside(x, innerWidth), offsetY: centerOutside(y, innerHeight) };
        }
        // Small hand translations also steer when the fingers hold the same pose.
        const shiftX = (steeringOrigin.offsetX + (steeringOrigin.x - wrist.x) * 2.5) * innerWidth;
        const shiftY = (steeringOrigin.offsetY + (wrist.y - steeringOrigin.y) * 2.5) * innerHeight;
        x += shiftX; y += shiftY;
        gripX += shiftX; gripY += shiftY;
        if (!advanced) {
            // Start at the center and steer with the whole hand. Finger shape
            // cannot move the cursor or interrupt a dwell in the default mode.
            x = (0.5 + (steeringOrigin.x - wrist.x) * 3.5) * innerWidth;
            y = (0.5 + (wrist.y - steeringOrigin.y) * 3) * innerHeight;
        }
        // Lock the active finger through ambiguous frames. A deliberate transfer
        // cancels the old drag without sending a tap to the surface underneath.
        const middleContact = points[0].middleReach > 0.42 && points[0].middleDepth < 0.35;
        const panCandidate = advanced && middleArmed && middleContact && middleGap < pinchClosed &&
            gap > pinchOpen && now >= gesturesAfter && !hover?.element?.dataset.cameraZone;
        if (panCandidate) panSince ??= now;
        else panSince = null;
        const middlePinch = panCandidate && now - panSince >= 100;
        if (grip) {
            if (!grip.surface.isConnected) { reset(true); return; }
            if (middleGap <= pinchOpen && middleContact) {
                const gain = -Math.expm1(-(now - lastPointTime) / 42);
                const nextX = position.x + (gripX + grip.offsetX - position.x) * gain;
                const nextY = position.y + (gripY + grip.offsetY - position.y) * gain;
                transform(grip, nextX, nextY, 1, 0.07);
                position = { x: nextX, y: nextY };
                lastPointTime = now;
                return;
            }
            grip = null;
            middleArmed = false;
            gesturesAfter = now + 300;
            cursor.classList.remove('transforming', 'pinched');
            waitForNewAim = true;
        }
        if (panCandidate && !middlePinch) {
            zoomAim = null;
            cancelDwell();
            return;
        }
        if (middlePinch && (press || buttonPinch) && navigationSurface(press?.element || hover?.element)) {
            cancelPress();
        }
        if (advanced && points.length === 1 && !press && !middlePinch && now >= gesturesAfter &&
            updatePoseZoom(history[0], x, y, now)) return;
        if (press || middlePinch) zoomAim = null;
        // Curling the index finger can move its tip a button-height before contact.
        // Capture the last displayed aim as soon as the thumb and index start closing.
        const hoverTarget = hover?.target;
        if (advanced && !middlePinch && !press && !buttonPinch && armed && (hoverTarget?.matches(actionSelector) ||
            (hoverTarget?.matches(sceneSelector) && hoverTarget.style.cursor === 'pointer')) &&
            (hover.openGap - gap > Math.max(0.065, hover.openGap * 0.10) || gap < pinchClosed)) {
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
        if (!buttonPinch && !press && position && keepButtonHover(x, y, now)) {
            x = position.x;
            y = position.y;
        }
        if (!position) position = { x, y };
        else {
            const dx = x - position.x, dy = y - position.y;
            const travel = Math.hypot(dx, dy);
            const baseRadius = Math.min(8, Math.max(3, Math.min(innerWidth, innerHeight) * 0.006));
            const noise = Math.hypot(calibration.noiseX * innerWidth, calibration.noiseY * innerHeight);
            const jitterRadius = Math.min(12, Math.max(baseRadius, noise));
            const fineMovement = travel < Math.max(32, Math.min(innerWidth, innerHeight) * 0.08);
            if (travel > jitterRadius) {
                // Settle gently onto a target at any webcam FPS. Large sweeps catch up faster.
                const responseMs = press ? 40 : fineMovement ? 130 : 55;
                const gain = -Math.expm1(-Math.min(80, now - lastPointTime) / responseMs);
                position.x += dx * gain;
                position.y += dy * gain;
            }
        }
        lastPointTime = now;
        let hit = hitAt(position.x, position.y);
        const settled = Math.hypot(x - position.x, y - position.y) < 9;
        if (hit.element && settled && !press && !buttonPinch && (!advanced || gap > pinchClosed) &&
            !hit.element.closest(actionSelector) && !(hit.element.matches(sceneSelector) && hit.element.style.cursor === 'pointer') &&
            now - lastAssistCheck >= 100) {
            lastAssistCheck = now;
            const nearby = nearbyControl(hit, position);
            if (nearby) {
                position = { x: nearby.x, y: nearby.y };
                hit = nearby.hit;
            }
        }
        if (!hit.element || (press && !press.element.isConnected)) { reset(); return; }
        showCursor(position.x, position.y);
        if (middleGap > pinchOpen) middleArmed = true;
        if (advanced && gap > pinchOpen) armed = true;
        if (middlePinch && !press && !buttonPinch) {
            const surface = navigationSurface(hit.element);
            if (surface) {
                grip = { surface, ...capturedPoint(hit.doc, position.x, position.y), span: 1,
                    offsetX: position.x - gripX, offsetY: position.y - gripY };
                setHover(null);
                closeChoices();
                transform(grip, position.x, position.y, 1, 0.07);
                return;
            }
        }
        if (!press && armed && gap < pinchClosed) {
            cancelDwell();
            const origin = capturedPoint(hit.doc, position.x, position.y);
            press = { ...hit, ...origin, last: origin, target: clickTarget(hit.element), scroll: scrollContainer(hit.element),
                pointerDrag: Boolean(hit.element.closest('#mode-3d canvas, #gallery-3d canvas, .vlm-crop-box, .vlm-resize-handle') ||
                    (!clickTarget(hit.element).matches(actionSelector) && hit.element.closest('.vlm-header, .leaflet-container'))), dragged: false };
            setHover({ ...hit, target: press.target });
            if (choices && !choices.contains(hit.element)) closeChoices();
            if (press.target.matches?.('input[type="range"]:enabled')) moveSlider(press.target, hit);
            press.surface = hit.element.closest('.input-overlay, #viewport, #gear-preview');
            if (press.surface) press.pointerDrag = false;
            // Scene taps have a short time limit. Start their pointer sequence
            // when a drag actually begins, or at release for a stationary tap.
            press.deferredDown = press.pointerDrag && hit.element.matches(sceneSelector);
            if (press.pointerDrag && !press.deferredDown) pointerDown(hit);
        }
        const released = gap > pinchOpen;
        cursor.classList.toggle('pinched', Boolean(press && !released));
        if (!press) {
            const target = clickTarget(hit.element);
            // A camera restart or scrolling panel can place a different button
            // under a stationary hand. Wait for fresh aim before starting its timer.
            const layoutMoved = hover && hover.doc === hit.doc && target !== hover.target &&
                Math.hypot(hit.x - hover.x, hit.y - hover.y) < 10 &&
                clickTarget(hover.doc.elementFromPoint(hover.x, hover.y)) !== hover.target;
            if (waitForNewAim || layoutMoved) {
                lastSelection = { target: null, x: position.x, y: position.y };
                waitForNewAim = false;
            }
            const openGap = target === hover?.target ? Math.max(hover.openGap ?? gap, gap) : gap;
            // The canvas resolves its virtual key during pointermove. Read the
            // resulting title and key before starting that key's dwell timer.
            dispatch(hit.element, 'pointermove', hit, 0);
            setHover({ ...hit, target, openGap });
            dispatch(hit.element, 'mousemove', hit, 0);
            pointToSelect(hit, target, now);
            return;
        }
        const down = press;
        const local = capturedPoint(down.doc, position.x, position.y);
        const travel = Math.hypot(local.x - down.x, local.y - down.y);
        // Closing the pinch often bends the index by about one button height.
        // Sliders and freely draggable surfaces should still respond immediately.
        const slop = down.target.matches(actionSelector) && !down.target.matches('input[type="range"]') ? 44 : 12;
        if (!released && travel > slop) down.dragged = true;
        if (down.deferredDown && (released || down.dragged)) {
            pointerDown(down);
            down.deferredDown = false;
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
                activate(down, down.target);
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
    function recenter(point) {
        reset();
        // Wait for movement before allowing a dwell click beneath the new cursor.
        lastSelection = { target: null, x: innerWidth / 2, y: innerHeight / 2 };
        return { x: point.wrist.x, y: point.wrist.y, offsetX: 0.5 - point.x, offsetY: 0.5 - point.y };
    }
    function mode() {
        if (pair) return 'Pan And Zoom';
        if (grip) return 'Pan';
        if (zoomAim?.active) return 'Zoom';
        if (press?.dragged) {
            if (press.surface) return press.surface.id === 'gear-preview' ? 'Rotate' : 'Pan';
            if (press.element.matches(sceneSelector)) return press.element.closest('.camera-inspecting') ? 'Pan' : 'Rotate';
        }
        return 'Cursor';
    }
    return { update, reset, recenter, mode };
}
