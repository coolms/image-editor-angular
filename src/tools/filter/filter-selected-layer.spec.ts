import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { SliderFilterComponent } from './slider-filter.component';
import { ToggleFilterComponent } from './toggle-filter.component';
import { ImageEditorStateService } from '../../services/image-editor-state.service';
import type { LayerKind } from '../../types/layer.types';
import type { SliderFilterConfig, ToggleFilterConfig } from './filter.types';

/**
 * A filter acts on the selected layer. It changes an image's pixels: with the image selected (or nothing), it is
 * offered; with a shape or text selected, the panel says so and its controls are off, never changing the image under
 * the selected layer.
 */
describe('Filters act on the selected layer', () => {
    let kind: ReturnType<typeof signal<LayerKind | null>>;
    const SLIDER: SliderFilterConfig = {
        type: 'slider', filterName: 'brightness', label: 'Brightness', icon: 'bi-sun', min: -1, max: 1, step: 0.05,
        default: 0, paramKey: 'brightness',
    } as SliderFilterConfig;
    const TOGGLE: ToggleFilterConfig = { type: 'toggle', filterName: 'grayscale', label: 'Grayscale', icon: 'bi-circle-half' } as ToggleFilterConfig;

    function build<T>(component: new (...a: never[]) => T, config: unknown): HTMLElement {
        TestBed.configureTestingModule({
            imports: [component as never],
            providers: [{
                provide: ImageEditorStateService,
                useValue: {
                    activeLayerKind: kind,
                    isReady: signal(true),
                    engine: signal(null),
                    setActiveTool: () => undefined,
                    appliedFilters: signal([]),
                    filterApplied: () => false,
                },
            }],
        });
        const f = TestBed.createComponent(component as never);
        (f as unknown as { componentRef: { setInput: (k: string, v: unknown) => void } }).componentRef.setInput('config', config);
        (f as unknown as { detectChanges: () => void }).detectChanges();
        return (f as unknown as { nativeElement: HTMLElement }).nativeElement;
    }

    beforeEach(() => (kind = signal<LayerKind | null>(null)));

    for (const selected of [null, 'image'] as const) {
        it(`the slider is offered with ${selected === null ? 'nothing' : 'the image'} selected`, () => {
            kind.set(selected);
            const el = build(SliderFilterComponent, SLIDER);
            expect(el.querySelector('[data-test="filter-vector-layer"]')).toBeNull();
            expect((el.querySelector('input[type=range]') as HTMLInputElement).disabled).toBe(false);
        });
    }

    for (const selected of ['shape', 'text'] as const) {
        it(`with a ${selected} selected, the slider says why and is off`, () => {
            kind.set(selected);
            const el = build(SliderFilterComponent, SLIDER);
            expect(el.querySelector('[data-test="filter-vector-layer"]')).not.toBeNull();
            expect((el.querySelector('input[type=range]') as HTMLInputElement).disabled).toBe(true);
        });
    }

    it('with text selected, a toggle filter says why and is off', () => {
        kind.set('text');
        const el = build(ToggleFilterComponent, TOGGLE);
        expect(el.querySelector('[data-test="filter-vector-layer"]')).not.toBeNull();
        expect((el.querySelector('.toggle-filter__btn') as HTMLButtonElement).disabled).toBe(true);
    });
});

/**
 * A slider's change shows on the picture before Apply. A save takes the picture as it shows, so the change stays on it:
 * taken back after the save, the screen and the file differed, and the next save lost it without a word.
 */
describe('a slider moved and not applied', () => {
    const SLIDER = {
        type: 'slider', filterName: 'brightness', label: 'Brightness', icon: 'bi-sun', min: -1, max: 1, step: 0.05,
        default: 0, paramKey: 'brightness',
    } as SliderFilterConfig;

    async function moved(): Promise<{ state: ImageEditorStateService; close: () => void; undone: () => number }> {
        let undone = 0;
        const state = new ImageEditorStateService();
        (state as unknown as { engineInstance: { set(value: unknown): void } }).engineInstance.set({
            applyFilter: () => Promise.resolve(),
            undo: () => { undone++; return Promise.resolve(); },
            clearRedoStack: () => undefined,
        });
        state.setActiveTool('brightness');
        TestBed.configureTestingModule({ imports: [SliderFilterComponent], providers: [{ provide: ImageEditorStateService, useValue: state }] });
        const fixture = TestBed.createComponent(SliderFilterComponent);
        fixture.componentRef.setInput('config', SLIDER);
        fixture.detectChanges();
        fixture.componentInstance.onSliderInput(0.5);
        await new Promise((done) => setTimeout(done));
        return { state, close: () => fixture.destroy(), undone: () => undone };
    }

    it('stays on the picture when the tool closes for a save', async () => {
        const { state, close, undone } = await moved();
        state.closeToolForSave();
        close();
        await new Promise((done) => setTimeout(done));
        expect(state.activeTool()).toBeNull();
        expect(undone()).toBe(0);
    });

    it('is taken back when the person closes the tool, after a save too', async () => {
        const { state, close, undone } = await moved();
        state.closeToolForSave();
        state.setActiveTool('brightness');
        state.setActiveTool(null);
        close();
        await new Promise((done) => setTimeout(done));
        expect(undone()).toBe(1);
    });
});
