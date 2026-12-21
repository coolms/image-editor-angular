import { FabricEngineAdapter } from './fabric-engine.adapter';
import { ImageEditorStateService } from '../services/image-editor-state.service';

/** A plain image of the given size, as a PNG blob. */
async function anImage(width: number, height: number): Promise<Blob> {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (context === null) throw new Error('no 2d context');
    context.fillStyle = '#c33';
    context.fillRect(0, 0, width, height);
    return new Promise((resolve, reject) => canvas.toBlob(b => (b ? resolve(b) : reject(new Error('no blob'))), 'image/png'));
}

/**
 * A saved image keeps the original's dimensions: the editor shows a large image fitted into a
 * small canvas, zoomed out, and what it saves is the image at its own size, never the size it was shown at -- an
 * overwrite at the shown size would replace the original with a smaller copy, silently.
 */
describe('FabricEngineAdapter -- a saved image keeps the original\'s dimensions', () => {
    let container: HTMLElement;
    let engine: FabricEngineAdapter | null = null;

    beforeEach(() => {
        container = document.createElement('div');
        container.style.width = '200px';
        container.style.height = '150px';
        document.body.appendChild(container);
    });

    afterEach(() => {
        engine?.destroy();
        engine = null;
        container.remove();
    });

    // Each case decodes, filters and encodes a real 640x480 image on the main thread; in a full suite on a busy machine
    // that can pass the 5 s default, so the cases get a longer limit.
    const ROUND_TRIP_MS = 20000;

    for (const format of ['png', 'jpeg'] as const) {
        it(`open and save: a 640x480 image shown at a quarter of its size is saved 640x480 (${format})`, async () => {
            engine = await FabricEngineAdapter.create({ container });
            await engine.loadImage(await anImage(640, 480), 'large.png');
            engine.setZoom(0.25);

            const saved = await createImageBitmap(await engine.export(format));

            expect([saved.width, saved.height]).toEqual([640, 480]);
        }, ROUND_TRIP_MS);

        it(`open, edit, save: a 640x480 image edited while shown at a quarter of its size is saved 640x480 (${format})`, async () => {
            engine = await FabricEngineAdapter.create({ container });
            // Opened from the bytes the read served (a blob, as the host hands them over).
            await engine.loadImage(await anImage(640, 480), 'large.png');
            engine.setZoom(0.25);
            // Edited: a filter on the pixels, and a shape and a text layered over them.
            await engine.applyFilter('sepia');
            engine.addShape('rect');
            engine.addText({ text: 'edited' });

            const saved = await createImageBitmap(await engine.export(format));

            expect([saved.width, saved.height]).toEqual([640, 480]);
        }, ROUND_TRIP_MS);
    }
});

/**
 * The picture fits its area until the person chooses a zoom. A phone's photo opened in a dialog was drawn at 5%: the fit
 * was worked out while the area was still being laid out, and a later resize only updated the stored fit.
 */
describe('the picture keeps fitting its area until the person zooms', () => {
    function stateWith(fitFor: (width: number) => number): { state: ImageEditorStateService; zoom: () => number } {
        let zoom = 1;
        const engine = {
            getFitZoom: (size: { width: number; height: number }) => fitFor(size.width),
            setZoom: (scale: number) => { zoom = scale; },
            resetZoom: () => { zoom = 1; },
        };
        const state = new ImageEditorStateService();
        (state as unknown as { engineInstance: { set(value: unknown): void } }).engineInstance.set(engine);
        return { state, zoom: () => zoom };
    }

    it('is nobody\'s choice after a fit, and the person\'s after a zoom button, until the zoom is reset', () => {
        const { state } = stateWith((width) => width / 2448);
        state.applyFitZoom({ width: 40, height: 60 });
        expect(state.zoomChosen()).toBe(false);

        state.zoomIn();
        expect(state.zoomChosen()).toBe(true);

        state.resetZoom();
        expect(state.zoomChosen()).toBe(false);
    });

    it('fits again at the real size, as the area grows, while nobody has chosen a zoom', () => {
        const { state, zoom } = stateWith((width) => width / 2448);
        state.applyFitZoom({ width: 40, height: 60 });
        expect(zoom()).toBe(0.05);

        state.applyFitZoom({ width: 400, height: 600 });
        expect(zoom()).toBeCloseTo(400 / 2448, 5);
        expect(state.zoomChosen()).toBe(false);
    });
});
