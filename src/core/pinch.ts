/**
 * Two fingers on the picture: it scales by how far they spread, and the point of the picture first held between them
 * stays between them as they move. Pure arithmetic over the canvas's view (its zoom and the offset of the picture's
 * origin, both in canvas pixels), so it is tested without a canvas.
 */

export interface CanvasPoint {
    readonly x: number;
    readonly y: number;
}

/** The view a pinch starts from or comes to. */
export interface PinchView {
    readonly zoom: number;
    readonly offset: CanvasPoint;
}

/** The pinch as the fingers first met the canvas: the view then, the midpoint, and the spread. */
export interface PinchStart {
    readonly view: PinchView;
    readonly mid: CanvasPoint;
    readonly spread: number;
}

export const midpoint = (a: CanvasPoint, b: CanvasPoint): CanvasPoint => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
export const spreadOf = (a: CanvasPoint, b: CanvasPoint): number => Math.hypot(a.x - b.x, a.y - b.y);

/** A pinch begun by two fingers; null when they are on one spot, which could scale nothing. */
export function startPinch(view: PinchView, a: CanvasPoint, b: CanvasPoint): PinchStart | null {
    const spread = spreadOf(a, b);
    return spread > 0 ? { view, mid: midpoint(a, b), spread } : null;
}

/**
 * The view the fingers have come to: the zoom scaled by the spread, held within `min` and `max`, and the offset that puts
 * the picture's point first between the fingers back between them.
 */
export function pinchedView(start: PinchStart, a: CanvasPoint, b: CanvasPoint, min: number, max: number): PinchView {
    const zoom = Math.min(max, Math.max(min, start.view.zoom * (spreadOf(a, b) / start.spread)));
    // The picture's point under the first midpoint, in the picture's own pixels.
    const held = {
        x: (start.mid.x - start.view.offset.x) / start.view.zoom,
        y: (start.mid.y - start.view.offset.y) / start.view.zoom,
    };
    const mid = midpoint(a, b);

    return { zoom, offset: { x: mid.x - held.x * zoom, y: mid.y - held.y * zoom } };
}

/** Two taps close in time and place: the second within `ms` of the first and `px` of it. */
export function isDoubleTap(
    first: { readonly at: number; readonly point: CanvasPoint } | null,
    second: { readonly at: number; readonly point: CanvasPoint },
    ms = 300,
    px = 24,
): boolean {
    return first !== null && second.at - first.at <= ms && spreadOf(first.point, second.point) <= px;
}
