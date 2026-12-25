import type { Textbox } from 'fabric/es';
import { FabricEngineAdapter } from './fabric-engine.adapter';
import { ImageEditorStateService } from '../services/image-editor-state.service';
import { isDoubleTap, pinchedView, startPinch } from '../core/pinch';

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

/** A picture no two parts of which are alike, so a crop or a layer in another place gives other pixels. */
async function aPicture(width: number, height: number): Promise<Blob> {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (context === null) throw new Error('no 2d context');
    for (let x = 0; x < width; x += 10) {
        for (let y = 0; y < height; y += 10) {
            context.fillStyle = `rgb(${Math.round(255 * x / width)}, ${Math.round(255 * y / height)}, 90)`;
            context.fillRect(x, y, 10, 10);
        }
    }
    return new Promise((resolve, reject) => canvas.toBlob(b => (b ? resolve(b) : reject(new Error('no blob'))), 'image/png'));
}

/**
 * The area the picture is edited in changes its size while things stand on the picture: the window, the side panel's edge,
 * a phone turned. Nothing on the picture may move for it, neither what is seen nor what is saved.
 */
describe('FabricEngineAdapter -- the editing area changes its size', () => {
    const ROUND_TRIP_MS = 20000;
    let container: HTMLElement;
    let engine: FabricEngineAdapter;

    beforeEach(async () => {
        container = document.createElement('div');
        container.style.width = '600px';
        container.style.height = '400px';
        document.body.appendChild(container);
        engine = await FabricEngineAdapter.create({ container });
        await engine.loadImage(await aPicture(320, 240), 'picture.png');
    });

    afterEach(() => {
        engine.destroy();
        container.remove();
    });

    /** The fabric canvas under the engine: a drag is a press, a change of the object with its corners, and its end. */
    const canvasOf = () => (engine as unknown as {
        canvas: { getActiveObject(): { left: number; set(v: object): void; setCoords(): void }; fire(name: string, e: object): void };
    }).canvas;

    /** Where the picture's middle is seen in the area. */
    function seenAt(): { x: number; y: number } {
        const box = engine.getImageBounds()!;
        const zoom = engine.getZoom();
        const offset = engine.getPanOffset();
        return { x: (box.x + box.width / 2) * zoom + offset.x, y: (box.y + box.height / 2) * zoom + offset.y };
    }

    it('saves a shape and a text where they were put, whatever size the area has taken since', () => {
        engine.addShape('rect');
        engine.addText({ text: 'here' });
        const saved = engine.exportDataUrl('png');

        engine.setCanvasDimensions({ width: 380, height: 240 });
        expect(engine.exportDataUrl('png') === saved, 'a smaller area').toBe(true);

        engine.setCanvasDimensions({ width: 900, height: 700 });
        expect(engine.exportDataUrl('png') === saved, 'a larger area').toBe(true);
    }, ROUND_TRIP_MS);

    it('undoes a move to the place the shape had on the picture, also after the area changed', async () => {
        engine.addShape('rect');
        const before = engine.exportDataUrl('png');
        const canvas = canvasOf();
        const shape = canvas.getActiveObject();
        canvas.fire('mouse:down', { target: shape, e: new MouseEvent('mousedown') });
        shape.set({ left: shape.left + 60 });
        shape.setCoords();
        canvas.fire('object:modified', { target: shape });
        const moved = engine.exportDataUrl('png');
        expect(moved === before, 'the move is seen in what is saved').toBe(false);

        engine.setCanvasDimensions({ width: 380, height: 240 });
        await engine.undo();
        expect(engine.exportDataUrl('png') === before, 'undone').toBe(true);

        engine.setCanvasDimensions({ width: 700, height: 500 });
        await engine.redo();
        expect(engine.exportDataUrl('png') === moved, 'done again').toBe(true);
    }, ROUND_TRIP_MS);

    it('undoes a move made before a crop, when the area changed between the two', async () => {
        engine.addShape('rect');
        const before = engine.exportDataUrl('png');
        const canvas = canvasOf();
        const shape = canvas.getActiveObject();
        canvas.fire('mouse:down', { target: shape, e: new MouseEvent('mousedown') });
        shape.set({ left: shape.left + 60 });
        shape.setCoords();
        canvas.fire('object:modified', { target: shape });

        engine.setCanvasDimensions({ width: 380, height: 240 });
        const box = engine.getImageBounds()!;
        await engine.crop({ x: box.x + 20, y: box.y + 10, width: 200, height: 150 });
        engine.setCanvasDimensions({ width: 640, height: 480 });
        await engine.undo();
        await engine.undo();

        expect(engine.exportDataUrl('png') === before).toBe(true);
    }, ROUND_TRIP_MS);

    it('cuts out the part the crop frame was drawn around, when the area changes while the frame is open', async () => {
        const cut = async (between: () => void) => {
            await engine.reset();
            await engine.enterCropMode();
            engine.setCropAspectRatio(1);
            between();
            await engine.crop(engine.getCropRect()!);
            await engine.exitCropMode();
            return { size: engine.getCanvasSize(), saved: engine.exportDataUrl('png') };
        };
        const plain = await cut(() => undefined);
        const resized = await cut(() => engine.setCanvasDimensions({ width: 390, height: 300 }));

        expect(plain.size.width, 'a part of the picture').toBeLessThan(320);
        expect(resized.size).toEqual(plain.size);
        expect(resized.saved === plain.saved).toBe(true);
    }, ROUND_TRIP_MS);

    it('keeps in the middle what a view zoomed by hand has there', () => {
        engine.setZoom(2);
        engine.pan(-70, 40);
        const held = () => {
            const zoom = engine.getZoom();
            const offset = engine.getPanOffset();
            return { x: (size.width / 2 - offset.x) / zoom, y: (size.height / 2 - offset.y) / zoom };
        };
        let size = { width: 600, height: 400 };
        const before = held();

        size = { width: 390, height: 520 };
        engine.setCanvasDimensions(size);

        expect(engine.getZoom()).toBe(2);
        expect(held().x).toBeCloseTo(before.x, 6);
        expect(held().y).toBeCloseTo(before.y, 6);
    });

    it('shows the picture in the middle of the new size when it is fitted, reset or cropped', async () => {
        engine.setZoom(3);
        engine.pan(200, -90);
        engine.setCanvasDimensions({ width: 390, height: 520 });

        engine.resetZoom();
        engine.setZoom(engine.getFitZoom({ width: 390, height: 520 }));
        expect(seenAt().x).toBeCloseTo(195, 6);
        expect(seenAt().y).toBeCloseTo(260, 6);

        engine.pan(33, 44);
        engine.resetPan();
        expect(engine.getZoom()).toBeCloseTo(390 * 0.95 / 320, 6);
        expect(seenAt().x).toBeCloseTo(195, 6);
        expect(seenAt().y).toBeCloseTo(260, 6);

        const box = engine.getImageBounds()!;
        await engine.crop({ x: box.x, y: box.y, width: 100, height: 80 });
        expect(engine.getZoom()).toBe(1);
        expect(seenAt().x).toBeCloseTo(195, 6);
        expect(seenAt().y).toBeCloseTo(260, 6);
    }, ROUND_TRIP_MS);
});

/**
 * A crop and a resize put another picture in place of the one shown. The steps made before them, and after, are undone and
 * done again on the picture they were made on, so what is seen and saved is what was there at that step.
 */
describe('FabricEngineAdapter -- a step beside a crop or a resize is undone', () => {
    const ROUND_TRIP_MS = 20000;
    type Held = { left: number; top: number; selectable: boolean; evented: boolean; set(v: object): void; setCoords(): void };
    let container: HTMLElement;
    let engine: FabricEngineAdapter;

    beforeEach(async () => {
        container = document.createElement('div');
        container.style.width = '600px';
        container.style.height = '400px';
        document.body.appendChild(container);
        engine = await FabricEngineAdapter.create({ container });
        await engine.loadImage(await aPicture(320, 240), 'picture.png');
    });

    afterEach(() => {
        engine.destroy();
        container.remove();
    });

    const inside = () => engine as unknown as {
        image: Held;
        canvas: { getActiveObject(): Held; getObjects(): Held[]; fire(name: string, e: object): void };
    };
    const saved = (): string => engine.exportDataUrl('png');

    function drag(held: Held, by: number): void {
        const { canvas } = inside();
        canvas.fire('mouse:down', { target: held, e: new MouseEvent('mousedown') });
        held.set({ left: held.left + by });
        held.setCoords();
        canvas.fire('object:modified', { target: held });
    }

    const cuts: Record<string, () => Promise<void>> = {
        'a crop': async () => {
            const box = engine.getImageBounds()!;
            await engine.crop({ x: box.x + 20, y: box.y + 10, width: 120, height: 90 });
        },
        'a resize': () => engine.resize({ width: 100, height: 160 }),
    };

    for (const [name, cut] of Object.entries(cuts)) {
        it(`undoes what was done to the picture before ${name}, a step at a time`, async () => {
            const states = [saved()];
            for (const step of [() => engine.rotate(90), () => engine.flip('horizontal'), () => engine.applyFilter('sepia')]) {
                await step();
                states.push(saved());
            }
            expect(new Set(states).size, 'each step is seen').toBe(4);
            await cut();
            const last = saved();

            for (const state of [...states].reverse()) {
                await engine.undo();
                expect(saved() === state, `back at step ${states.indexOf(state)}`).toBe(true);
            }
            expect(engine.canUndo()).toBe(false);

            for (const state of [...states.slice(1), last]) {
                await engine.redo();
                expect(saved() === state, `on at step ${states.indexOf(state)}`).toBe(true);
            }
        }, ROUND_TRIP_MS);

        it(`does again what was done after ${name}`, async () => {
            await cut();
            const plain = saved();
            await engine.rotate(90);
            const turned = saved();

            await engine.undo();
            await engine.undo();
            await engine.redo();
            expect(saved() === plain, 'the picture put in place').toBe(true);
            await engine.redo();
            expect(saved() === turned, 'turned').toBe(true);
        }, ROUND_TRIP_MS);

        it(`leaves a dragged picture and what stands on it in their places when ${name} is undone`, async () => {
            engine.addShape('rect');
            const shape = inside().canvas.getActiveObject();
            const first = { box: engine.getImageBounds(), left: shape.left, saved: saved() };
            drag(inside().image, 70);
            const dragged = { box: engine.getImageBounds(), left: shape.left, saved: saved() };
            drag(shape, 40);
            const moved = { box: engine.getImageBounds(), left: shape.left, saved: saved() };

            await cut();
            for (const state of [moved, dragged, first]) {
                await engine.undo();
                expect(engine.getImageBounds()).toEqual(state.box);
                expect(shape.left).toBeCloseTo(state.left, 6);
                expect(saved() === state.saved).toBe(true);
            }
        }, ROUND_TRIP_MS);

        it(`has one picture, under everything, and names it in the list of layers after ${name}`, async () => {
            engine.addShape('rect');
            const names = () => engine.getLayers().map(layer => layer.name);
            const before = names();
            const held = inside().canvas.getObjects().length;

            for (const step of [cut, () => engine.undo(), () => engine.redo()]) {
                await step();
                expect(names()).toEqual(before);
                expect(inside().canvas.getObjects().length).toBe(held);
            }
        }, ROUND_TRIP_MS);

        it(`keeps a picture that is hidden or see-through during ${name}`, async () => {
            await cut();
            const plain = saved();
            await engine.undo();
            const picture = engine.getLayers().at(-1)!.id;

            engine.setLayerVisibility(picture, false);
            await cut();
            expect(engine.getLayers().at(-1)!.visible).toBe(false);
            engine.setLayerVisibility(picture, true);
            expect(saved() === plain, 'hidden').toBe(true);

            await engine.reset();
            engine.setLayerOpacity(picture, 0);
            await cut();
            expect(engine.getLayers().at(-1)!.opacity).toBe(0);
            engine.setLayerOpacity(picture, 1);
            expect(saved() === plain, 'see-through').toBe(true);
        }, ROUND_TRIP_MS);
    }

    it('moves what stands on the picture with it: by the cut of a crop, by the scale of a resize', async () => {
        engine.addShape('rect');
        const shape = inside().canvas.getActiveObject() as Held & { scaleX: number; scaleY: number };
        const place = () => {
            const box = engine.getImageBounds()!;
            return { x: shape.left - box.x, y: shape.top - box.y, scaleX: shape.scaleX, scaleY: shape.scaleY };
        };
        expect(place()).toEqual({ x: 160, y: 120, scaleX: 1, scaleY: 1 });

        await cuts['a crop']();
        expect(place()).toEqual({ x: 140, y: 110, scaleX: 1, scaleY: 1 });
        await engine.undo();

        await cuts['a resize']();
        expect(place().x).toBeCloseTo(50, 6);
        expect(place().y).toBeCloseTo(80, 6);
        expect(place().scaleX).toBeCloseTo(100 / 320, 6);
        expect(place().scaleY).toBeCloseTo(160 / 240, 6);
        await engine.undo();
        expect(place()).toEqual({ x: 160, y: 120, scaleX: 1, scaleY: 1 });
    }, ROUND_TRIP_MS);

    it('says how the picture is turned when a crop is undone and done again', async () => {
        let angle = -1;
        engine.on('imageLoaded', () => { angle = 0; });
        engine.on('imageTransformed', t => { angle = t.angle; });
        await engine.rotate(90);
        await cuts['a crop']();
        expect(angle).toBe(0);
        await engine.undo();
        expect(angle).toBe(90);
        await engine.redo();
        expect(angle).toBe(0);
    }, ROUND_TRIP_MS);

    it('lets the picture be taken hold of after a crop is undone, and not while a crop frame is open', async () => {
        const free = () => [inside().image.selectable, inside().image.evented];
        await engine.enterCropMode();
        await engine.crop(engine.getCropRect()!);
        await engine.exitCropMode();
        expect(free()).toEqual([true, true]);
        await engine.undo();
        expect(free()).toEqual([true, true]);

        await engine.redo();
        await engine.enterCropMode();
        await engine.undo();
        expect(free()).toEqual([false, false]);
        await engine.exitCropMode();
        expect(free()).toEqual([true, true]);
    }, ROUND_TRIP_MS);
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

/** Two fingers zoom the picture about the point between them; a double tap goes from fitted to 100% and back. */
describe('a pinch and a double tap on the picture', () => {
    it('scales by the spread and keeps the held point between the fingers as they move', () => {
        const start = startPinch({ zoom: 0.5, offset: { x: 10, y: 20 } }, { x: 100, y: 100 }, { x: 200, y: 100 })!;
        // Spread doubles, midpoint moves 30px right.
        const view = pinchedView(start, { x: 80, y: 100 }, { x: 280, y: 100 }, 0.05, 10);
        expect(view.zoom).toBeCloseTo(1, 6);
        // The picture's point first under (150, 100) was ((150-10)/0.5, (100-20)/0.5) = (280, 160); it is now at (180, 100).
        expect(280 * view.zoom + view.offset.x).toBeCloseTo(180, 6);
        expect(160 * view.zoom + view.offset.y).toBeCloseTo(100, 6);
    });

    it('holds the zoom within its range, and starts nothing from two fingers on one spot', () => {
        const start = startPinch({ zoom: 1, offset: { x: 0, y: 0 } }, { x: 0, y: 0 }, { x: 10, y: 0 })!;
        expect(pinchedView(start, { x: 0, y: 0 }, { x: 1000, y: 0 }, 0.05, 10).zoom).toBe(10);
        expect(pinchedView(start, { x: 0, y: 0 }, { x: 0.01, y: 0 }, 0.05, 10).zoom).toBe(0.05);
        expect(startPinch({ zoom: 1, offset: { x: 0, y: 0 } }, { x: 5, y: 5 }, { x: 5, y: 5 })).toBeNull();
    });

    it('takes two taps close in time and place as a double tap, and nothing else', () => {
        const first = { at: 1000, point: { x: 50, y: 50 } };
        expect(isDoubleTap(first, { at: 1250, point: { x: 60, y: 55 } })).toBe(true);
        expect(isDoubleTap(first, { at: 1400, point: { x: 50, y: 50 } })).toBe(false);
        expect(isDoubleTap(first, { at: 1100, point: { x: 120, y: 50 } })).toBe(false);
        expect(isDoubleTap(null, first)).toBe(false);
    });

    it('a double tap on the fitted picture shows it at 100% under the finger, and another returns to fitting', () => {
        let zoom = 1;
        let offset = { x: 0, y: 0 };
        const engine = {
            getFitZoom: () => 0.2,
            setZoom: (scale: number) => { zoom = scale; },
            resetZoom: () => { zoom = 1; offset = { x: 0, y: 0 }; },
            getPanOffset: () => offset,
            setPanOffset: (next: { x: number; y: number }) => { offset = next; },
        };
        const state = new ImageEditorStateService();
        (state as unknown as { engineInstance: { set(value: unknown): void } }).engineInstance.set(engine);
        state.applyFitZoom({ width: 400, height: 600 });
        expect(state.currentZoom()).toBeCloseTo(0.2, 6);

        state.toggleFitAndActualSize({ x: 100, y: 200 });
        expect(state.currentZoom()).toBe(1);
        expect(state.zoomChosen()).toBe(true);
        // The picture's point under the tap, (100/0.2, 200/0.2) = (500, 1000), is still under it.
        expect(500 * zoom + offset.x).toBeCloseTo(100, 6);
        expect(1000 * zoom + offset.y).toBeCloseTo(200, 6);

        state.toggleFitAndActualSize({ x: 100, y: 200 });
        expect(state.currentZoom()).toBeCloseTo(0.2, 6);
        expect(state.zoomChosen()).toBe(false);
    });
});

/**
 * A text on the picture is typed in where it stands. fabric keeps that to itself: said to nobody, the words were no edit
 * after a save (closing asked nothing, and a page offered no Save), and Undo took the whole text away.
 */
describe('typing in a text on the picture is an edit', () => {
    let container: HTMLElement;
    let engine: FabricEngineAdapter;
    let said: number;

    beforeEach(async () => {
        container = document.createElement('div');
        container.style.width = '400px';
        container.style.height = '300px';
        document.body.appendChild(container);
        engine = await FabricEngineAdapter.create({ container });
        await engine.loadImage(await anImage(320, 240), 'photo.png');
        engine.addText({ text: 'Text' });
        said = 0;
        engine.on('historyStateChanged', () => { said++; });
    });

    afterEach(() => {
        engine.destroy();
        container.remove();
    });

    const canvas = () => (engine as unknown as {
        canvas: { getActiveObject(): Textbox; getObjects(): Textbox[]; discardActiveObject(): void; fire(name: string, e: object): void };
    }).canvas;
    /** What a person does: into the text, and the keys, through the field fabric reads them from. */
    function type(text: Textbox, words: string): void {
        if (!text.isEditing) text.enterEditing();
        const field = text.hiddenTextarea;
        if (field === null) throw new Error('the text takes no typing');
        field.value = words;
        field.setSelectionRange(words.length, words.length);
        field.dispatchEvent(new Event('input'));
    }

    it('said at the first letter, and one step of the history once it ends', async () => {
        const text = canvas().getActiveObject();
        type(text, 'H');
        expect(text.text).toBe('H');
        expect(said, 'while it is being typed').toBe(1);
        type(text, 'Hello');
        canvas().discardActiveObject();

        await engine.undo();
        expect(text.text).toBe('Text');
        expect(canvas().getObjects(), 'the text itself stays').toContain(text);
        await engine.redo();
        expect(text.text).toBe('Hello');
    });

    it('a text that grows taller is one step, not a move as well', async () => {
        const text = canvas().getActiveObject();
        const { width, height } = text;
        canvas().fire('mouse:down', { e: new MouseEvent('mousedown'), target: text });
        type(text, 'one\ntwo\nthree');
        canvas().discardActiveObject();
        expect(text.height).toBeGreaterThan(height * 2);
        await engine.undo();
        expect([text.text, text.width, text.height]).toEqual(['Text', width, height]);
        await engine.undo();
        expect(canvas().getObjects(), 'the step before it: the text was added').not.toContain(text);
        expect(engine.canUndo()).toBe(false);
    });

    it('a long word widens the text; Undo gives it its width again', async () => {
        const text = canvas().getActiveObject();
        const { width } = text;
        type(text, 'W'.repeat(60));
        canvas().discardActiveObject();
        const wide = text.width;
        expect(wide).toBeGreaterThan(width);
        await engine.undo();
        expect(text.width).toBe(width);
        await engine.redo();
        expect(text.width).toBe(wide);
    });

    it('Undo while typing takes the typing back, not the text; Redo brings it again', async () => {
        const text = canvas().getActiveObject();
        type(text, 'Hello');
        await engine.undo();
        expect(text.isEditing).toBe(false);
        expect(text.text).toBe('Text');
        expect(canvas().getObjects()).toContain(text);
        await engine.redo();
        expect(text.text).toBe('Hello');
    });

    it('Redo while typing keeps what is typed: the steps undone before it are gone', async () => {
        const text = canvas().getActiveObject();
        type(text, 'Hello');
        await engine.undo();
        type(text, 'Bye');
        await engine.redo();
        expect(text.text).toBe('Bye');
        expect(engine.canRedo()).toBe(false);
    });

    it('going into a text and out again without typing is no edit', () => {
        const text = canvas().getActiveObject();
        text.enterEditing();
        canvas().discardActiveObject();
        expect(said).toBe(0);
    });

    it('a picture taken while typing has the words, and leaving the text afterwards is no new edit', async () => {
        const text = canvas().getActiveObject();
        type(text, 'Hello');
        const picture = engine.export('png');
        expect(text.isEditing, 'the typing ended when the picture was taken').toBe(false);
        said = 0;
        await picture;
        canvas().discardActiveObject();
        expect(said).toBe(0);
        expect(text.text).toBe('Hello');
    });
});
