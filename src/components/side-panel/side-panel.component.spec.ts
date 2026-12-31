import { Component, signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { CoolmsImageEditorComponent } from '../coolms-image-editor.component';
import { SidePanelComponent } from './side-panel.component';
import { LayersPanelComponent } from '../../tools/layers/layers-panel.component';
import { ImageEditorStateService } from '../../services/image-editor-state.service';
import { ToolRegistryService } from '../../tools/tool-registry.service';
import { CropToolComponent } from '../../tools/crop/crop-tool.component';
import { IMAGE_EDITOR_SIDE_PANEL_WIDTH, type SidePanelWidthStore } from './panel-width';

@Component({ selector: 'coolms-image-editor-layers-panel', standalone: true, template: '<p class="the-layers">layers</p>' })
class LayersStandInComponent {}

@Component({ standalone: true, template: '<p class="crop-properties">the crop tool\'s properties</p>' })
class CropPropertiesComponent {}

/**
 * The editor's right side: the chosen tool's properties above, the layers below and always shown, whatever the tool;
 * its edge resizes it, 400px by default, and the width is kept for the person where the host keeps it.
 */
describe('SidePanelComponent -- properties above, layers always below, a resizable edge', () => {
    let fixture: ComponentFixture<SidePanelComponent>;
    let active: ReturnType<typeof signal<string | null>>;
    let saved: number[];

    function build(store: SidePanelWidthStore | null = null): HTMLElement {
        active = signal<string | null>(null);
        saved = [];
        TestBed.configureTestingModule({
            imports: [SidePanelComponent],
            providers: [
                {
                    provide: ImageEditorStateService,
                    useValue: {
                        activeTool: active,
                        setActiveTool: (id: string | null) => active.set(id),
                        canvasSize: signal({ width: 1200, height: 800 }),
                        layers: signal([{ id: 'base' }]),
                    },
                },
                ...(store !== null ? [{ provide: IMAGE_EDITOR_SIDE_PANEL_WIDTH, useValue: store }] : []),
            ],
        });
        TestBed.overrideComponent(SidePanelComponent, {
            remove: { imports: [LayersPanelComponent] },
            add: { imports: [LayersStandInComponent] },
        });
        TestBed.inject(ToolRegistryService).register({
            id: 'crop', labelKey: 'imageEditor.tool.crop', icon: 'bi-crop', group: 'transform', order: 10,
            component: CropPropertiesComponent,
        });
        fixture = TestBed.createComponent(SidePanelComponent);
        fixture.detectChanges();
        return fixture.nativeElement as HTMLElement;
    }

    const edge = (el: HTMLElement) => el.querySelector('[data-test="side-resize"]') as HTMLElement;

    it('shows the layers with no tool chosen, and still with a tool chosen', () => {
        const el = build();
        expect(el.querySelector('[data-test="layers-panel"] .the-layers')).not.toBeNull();
        active.set('crop');
        fixture.detectChanges();
        expect(el.querySelector('.crop-properties'), 'the tool\'s properties above').not.toBeNull();
        expect(el.querySelector('[data-test="layers-panel"] .the-layers'), 'the layers still below').not.toBeNull();
    });

    it('is 400px wide by default; the edge is a separator saying so', () => {
        const el = build();
        expect(el.style.width).toBe('400px');
        expect(edge(el).getAttribute('role')).toBe('separator');
        expect(edge(el).getAttribute('aria-valuenow')).toBe('400');
    });

    it('opens at the width kept for the person, and keeps each width chosen, within the limits', () => {
        const el = build({ load: () => 520, save: (w) => saved.push(w) });
        expect(el.style.width).toBe('520px');
        edge(el).dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }));
        edge(el).dispatchEvent(new KeyboardEvent('keydown', { key: 'Home' }));
        edge(el).dispatchEvent(new KeyboardEvent('keydown', { key: 'End' }));
        edge(el).dispatchEvent(new MouseEvent('dblclick'));
        fixture.detectChanges();
        expect(saved).toEqual([536, 280, 720, 400]);
        expect(el.style.width).toBe('400px');
    });

    it('a drag towards the canvas widens it, and the width is kept once, when the drag ends', () => {
        const el = build({ load: () => null, save: (w) => saved.push(w) });
        const at = (type: string, x: number) => {
            const e = new MouseEvent(type, { clientX: x, button: 0, bubbles: true }) as unknown as PointerEvent;
            Object.defineProperty(e, 'pointerId', { value: 1 });
            edge(el).dispatchEvent(e);
        };
        at('pointerdown', 1000);
        at('pointermove', 900);
        fixture.detectChanges();
        expect(el.style.width).toBe('500px');
        expect(saved).toEqual([]);
        at('pointerup', 900);
        expect(saved).toEqual([500]);
    });
});

/**
 * The whole editor at a phone's width, drawn: a row of tools, the picture over the whole width, what a tool opens in a sheet
 * under it, one thing at a time, and at the bottom the zoom and the names of the tabs.
 */
describe('The image editor on a narrow screen', () => {
    const ROUND_TRIP_MS = 20000;
    let fixture: ComponentFixture<CoolmsImageEditorComponent>;
    let state: ImageEditorStateService;
    let el: HTMLElement;

    /** Two frames: the areas' new sizes are told, and what they change is drawn. */
    async function settle(): Promise<void> {
        for (let turn = 0; turn < 2; turn++) {
            fixture.detectChanges();
            await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
        }
        fixture.detectChanges();
    }

    async function open(width: number, height: number): Promise<void> {
        const picture = document.createElement('canvas');
        picture.width = 640;
        picture.height = 480;
        picture.getContext('2d')!.fillRect(0, 0, 640, 480);
        TestBed.configureTestingModule({ imports: [CoolmsImageEditorComponent] });
        fixture = TestBed.createComponent(CoolmsImageEditorComponent);
        el = fixture.nativeElement as HTMLElement;
        size(width, height);
        fixture.componentRef.setInput('sourceUrl', picture.toDataURL('image/png'));
        fixture.componentRef.setInput('sourceFilename', 'photo.png');
        const ready = new Promise<void>((resolve, reject) => {
            fixture.componentInstance.engineReady.subscribe(() => resolve());
            fixture.componentInstance.failed.subscribe(reject);
        });
        fixture.detectChanges();
        await ready;
        state = fixture.debugElement.injector.get(ImageEditorStateService);
        await settle();
    }

    const size = (width: number, height: number) => { el.style.width = `${width}px`; el.style.height = `${height}px`; };
    const box = (selector: string) => el.querySelector(selector)!.getBoundingClientRect();
    const canvas = () => box('coolms-image-editor-canvas-mount');
    const sheet = () => el.querySelector('coolms-image-editor-side-panel') as HTMLElement;
    const names = () => box('[data-test="cms-toolbar-tabs"]');
    const foot = () => box('[data-test="cms-editor-statusbar"]');
    const onTab = (name: string) => press(`[data-tab="${name}"]`);
    async function press(selector: string): Promise<void> {
        (el.querySelector(selector) as HTMLElement).click();
        await settle();
    }

    it('gives the picture the whole width between one row of tools and the zoom, with the names of the tabs under them', async () => {
        await open(390, 700);
        const all = el.getBoundingClientRect();
        const tools = box('.cms-toolbar-tabs__tools');

        expect(canvas().width).toBe(390);
        expect(tools.top).toBeCloseTo(all.top, 0);
        expect(tools.height, 'one row').toBeLessThan(60);
        expect(canvas().top).toBeCloseTo(tools.bottom, 0);
        expect(canvas().bottom).toBeCloseTo(foot().top, 0);
        expect(names().top).toBeCloseTo(foot().bottom, 0);
        expect(names().bottom).toBeCloseTo(all.bottom, 0);
        expect(sheet().getBoundingClientRect().height, 'nothing is open').toBe(0);
        expect([...el.querySelectorAll('[role="tab"]')].map(b => b.textContent?.trim())).toEqual(['Home', 'Insert', 'Filters', 'View']);
        expect(el.querySelector('[data-test="image-size"]')!.textContent).toContain('640');
    }, ROUND_TRIP_MS);

    it('opens a tool between the picture and the zoom, with the picture whole above it, and closes it again', async () => {
        await open(390, 700);
        await onTab('insert');
        const before = foot();
        const tall = canvas().height;

        await press('[data-tool="text"]');
        const canvasAndSheet = tall;
        const open_ = sheet().getBoundingClientRect();
        expect(sheet().querySelector('.text-tool')).not.toBeNull();
        expect(foot().top, 'what is under it stays where it is').toBeCloseTo(before.top, 0);
        expect(open_.bottom).toBeCloseTo(before.top, 0);
        expect(open_.width).toBe(390);
        expect(canvas().bottom).toBeCloseTo(open_.top, 0);
        expect(open_.height, 'at most 45% of the height under the toolbar').toBeLessThanOrEqual(0.45 * canvasAndSheet + 1);
        const engine = state.engine()!;
        const seen = engine.getImageBounds()!;
        const top = seen.y * engine.getZoom() + engine.getPanOffset().y;
        expect(top).toBeGreaterThanOrEqual(0);
        expect(top + seen.height * engine.getZoom(), 'the whole picture above the sheet').toBeLessThanOrEqual(canvas().height);

        await press('[data-tool="text"]');
        expect(sheet().getBoundingClientRect().height).toBe(0);
        expect(canvas().height).toBeCloseTo(tall, 0);
    }, ROUND_TRIP_MS);

    it('shows one thing at a time: the details, the layers or a tool', async () => {
        await open(390, 700);
        await onTab('view');
        await press('[data-panel="details"]');
        expect(sheet().querySelector('[data-test="image-properties"]')).not.toBeNull();
        expect(sheet().querySelector('[data-test="layers-panel"]')).toBeNull();

        await press('[data-panel="layers"]');
        expect(sheet().querySelector('[data-test="layers-panel"]')).not.toBeNull();
        expect(sheet().querySelector('[data-test="image-properties"]')).toBeNull();

        await onTab('home');
        await press('[data-tool="crop"]');
        expect(sheet().querySelector('.crop-tool')).not.toBeNull();
        expect(sheet().querySelector('[data-test="layers-panel"]')).toBeNull();
        await onTab('view');
        expect(el.querySelector('[data-panel="layers"]')!.getAttribute('aria-pressed')).toBe('false');

        await press('.properties-panel__close');
        expect(sheet().getBoundingClientRect().height, 'the layers do not come back').toBe(0);

        await press('[data-panel="layers"]');
        await press('[data-test="layers-close"]');
        expect(sheet().getBoundingClientRect().height).toBe(0);

        await onTab('home');
        await press('[data-tool="crop"]');
        await onTab('view');
        await press('[data-panel="details"]');
        expect(state.activeTool(), 'the tool is put away').toBeNull();
        await press('[data-panel="details"]');
        expect(sheet().getBoundingClientRect().height).toBe(0);
    }, ROUND_TRIP_MS);

    it('resets every change from the details', async () => {
        await open(390, 700);
        await onTab('view');
        await press('[data-panel="details"]');
        expect((el.querySelector('[data-test="panel-reset"]') as HTMLButtonElement).disabled).toBe(true);
        state.engine()!.addShape('rect');
        await settle();
        expect(state.layers().length).toBe(2);

        (el.querySelector('[data-test="panel-reset"]') as HTMLButtonElement).click();
        await expect.poll(() => state.layers().length).toBe(1);
    }, ROUND_TRIP_MS);

    it('keeps the tool in use, and its frame, when the phone is turned and turned back', async () => {
        await open(390, 700);
        await press('[data-tool="crop"]');
        const tool = () => fixture.debugElement.query(By.directive(CropToolComponent))?.componentInstance as unknown;
        const inUse = tool();
        const frame = state.engine()!.getCropRect();
        expect(frame).not.toBeNull();

        size(900, 420);
        await settle();
        expect(el.querySelector('[data-tab="view"]'), 'a wide editor shows both beside the picture').toBeNull();
        expect(sheet().style.width).toBe('400px');
        expect(tool() === inUse).toBe(true);

        size(390, 700);
        await settle();
        expect(el.querySelector('[data-tab="view"]')).not.toBeNull();
        expect(tool() === inUse).toBe(true);
        expect(state.engine()!.getCropRect()).toEqual(frame);
    }, ROUND_TRIP_MS);

    const body = () => sheet().querySelector('.properties-panel__body') as HTMLElement;
    const apply = () => Array.from(sheet().querySelectorAll('button')).find(b => b.textContent?.trim() === 'Apply')!.getBoundingClientRect();

    it('keeps Apply at the lower edge of a sheet with more than it shows', async () => {
        await open(390, 520);
        for (const tool of ['crop', 'resize']) {
            await press(`[data-tool="${tool}"]`);
            const seen = body().getBoundingClientRect();
            expect(body().scrollHeight, `${tool}: more than the sheet shows`).toBeGreaterThan(body().clientHeight);
            for (const at of [0, body().scrollHeight]) {
                body().scrollTop = at;
                expect(apply().bottom, `${tool}, scrolled to ${at}`).toBeLessThanOrEqual(seen.bottom);
                expect(apply().top, `${tool}, scrolled to ${at}`).toBeGreaterThanOrEqual(seen.top);
            }
        }
    }, ROUND_TRIP_MS);

    it('puts Apply in the title of a low sheet, on a phone turned sideways, so that the tool itself is seen', async () => {
        await open(700, 390);
        for (const tool of ['crop', 'resize', 'filter-brightness']) {
            await onTab(tool.startsWith('filter') ? 'filter' : 'home');
            await press(`[data-tool="${tool}"]`);
            const title = box('.properties-panel__header');
            for (const at of [0, body().scrollHeight]) {
                body().scrollTop = at;
                expect(apply().top, `${tool}, scrolled to ${at}`).toBeGreaterThanOrEqual(title.top);
                expect(apply().bottom, `${tool}, scrolled to ${at}`).toBeLessThanOrEqual(title.bottom);
                expect(apply().right, `${tool}: beside the close button`).toBeLessThanOrEqual(box('.properties-panel__close').left);
            }
        }
        body().scrollTop = 0;
        const slider = box('.slider-filter__slider');
        expect(slider.top, 'the slider is seen').toBeGreaterThanOrEqual(body().getBoundingClientRect().top);
        expect(slider.bottom, 'the slider is seen').toBeLessThanOrEqual(body().getBoundingClientRect().bottom);

        size(390, 700);
        await settle();
        expect(apply().top, 'upright again, it is under the slider').toBeGreaterThanOrEqual(box('.slider-filter__slider').bottom);
    }, ROUND_TRIP_MS);

    it('moves the view with one finger while the Hand tool is on, and only then', async () => {
        await open(390, 700);
        const area = el.querySelector('.canvas-mount__container') as HTMLElement;
        const touch = (type: string, ...points: [number, number][]) => area.dispatchEvent(new TouchEvent(type, {
            touches: points.map(([x, y], identifier) => new Touch({ identifier, target: area, clientX: x, clientY: y })),
            bubbles: true, cancelable: true,
        }));
        const offset = () => state.engine()!.getPanOffset();
        const start = offset();

        touch('touchstart', [300, 420]);
        touch('touchmove', [340, 450]);
        touch('touchend');
        expect(offset(), 'the Hand tool is off').toEqual(start);

        state.toggleHandTool();
        await settle();
        touch('touchstart', [100, 200]);
        touch('touchmove', [120, 210]);
        touch('touchmove', [140, 230]);
        touch('touchend');
        expect(offset().x).toBeCloseTo(start.x + 40, 6);
        expect(offset().y).toBeCloseTo(start.y + 30, 6);

        // A second drag from the same spot at once is a drag, not a double tap: the zoom stays.
        const zoom = state.currentZoom();
        touch('touchstart', [100, 200]);
        expect(state.currentZoom()).toBe(zoom);
        // After two fingers, the one left on the picture does not carry it to where it stands.
        touch('touchstart', [100, 200], [200, 200]);
        touch('touchend', [200, 200]);
        const left = offset();
        touch('touchmove', [260, 260]);
        expect(offset()).toEqual(left);
    }, ROUND_TRIP_MS);
});
