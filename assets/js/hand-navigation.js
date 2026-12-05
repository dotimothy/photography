// One complete curl covers the photo viewer's native-to-maximum zoom range.
export function handZoomScale(curl) {
    return 1 + 4 * curl;
}

// Use the view under the hand. Controls floating over a scene keep their ordinary click behavior.
export function navigationSurface(element) {
    return element?.closest('#mode-3d canvas, #gallery-3d canvas, .input-overlay, #viewport, #mode-2d, #gallery-2d');
}

function moveGalleryWall(surface, { dx, dy, scale, x, y }) {
    const oldScale = Number(surface.dataset.handZoom || 1);
    const requested = oldScale * scale;
    const zoom = requested <= 1 + 1e-9 ? 1 : Math.min(5, requested);
    const ratio = zoom / oldScale;
    if (ratio !== 1) {
        surface.dataset.handZoom = zoom;
        if (zoom === 1) delete surface.dataset.handZoom;
        if (surface.id === 'mode-2d') {
            const wall = surface.querySelector('.hero-container');
            wall.style.zoom = zoom === 1 ? '' : zoom;
            wall.style.width = zoom === 1 ? '' : surface.clientWidth + 'px';
        } else {
            const style = surface.ownerDocument.defaultView.getComputedStyle(surface);
            const columns = Number(style.getPropertyValue('--col-count') || style.getPropertyValue('--auto-columns'));
            const usable = surface.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
            const tileWidth = (usable - (columns - 1) * parseFloat(style.columnGap)) / columns;
            surface.style.gridTemplateColumns = zoom === 1 ? '' : `repeat(${columns}, ${tileWidth * zoom}px)`;
        }
    }
    const rect = surface.getBoundingClientRect();
    surface.scrollBy({ left: (x - rect.left + surface.scrollLeft) * (ratio - 1) - dx,
        top: (y - rect.top + surface.scrollTop) * (ratio - 1) - dy, behavior: 'instant' });
    return ratio;
}

export function moveSurface(surface, motion) {
    const view = surface.ownerDocument.defaultView;
    if (surface.matches('#mode-2d, #gallery-2d')) {
        return moveGalleryWall(surface, motion);
    } else if (surface.id === 'viewport') {
        const applied = motion.scale === 1 ? 1 : view.zoomAt?.(motion.scale, motion.x, motion.y);
        if (motion.dx || motion.dy) view.pan?.(motion.dx, motion.dy);
        return applied ?? motion.scale;
    } else {
        surface.dispatchEvent(new view.CustomEvent('portfolio-hand-transform', { bubbles: true, detail: motion }));
        return motion.appliedScale ?? motion.scale;
    }
}
