import { Component, signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { SidePanelComponent } from './side-panel.component';
import { LayersPanelComponent } from '../../tools/layers/layers-panel.component';
import { ImageEditorStateService } from '../../services/image-editor-state.service';
import { ToolRegistryService } from '../../tools/tool-registry.service';
import { IMAGE_EDITOR_SIDE_PANEL_WIDTH, type SidePanelWidthStore } from '../../core/panel-width';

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
        expect(el.querySelector('.crop-properties')).withContext('the tool\'s properties above').not.toBeNull();
        expect(el.querySelector('[data-test="layers-panel"] .the-layers')).withContext('the layers still below').not.toBeNull();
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
