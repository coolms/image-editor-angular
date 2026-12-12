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
