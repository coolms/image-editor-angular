import { ChangeDetectionStrategy, Component, inject, input, signal } from '@angular/core';
import { IMAGE_EDITOR_TRANSLATOR } from '../../services/image-editor-host-ports';
import {
    IMAGE_EDITOR_SIDE_PANEL_WIDTH, SIDE_PANEL_DEFAULT_WIDTH, SIDE_PANEL_KEY_STEP, SIDE_PANEL_MAX_WIDTH,
    SIDE_PANEL_MIN_WIDTH, clampSidePanelWidth,
} from '../../core/panel-width';
import { PropertiesPanelComponent } from '../properties-panel/properties-panel.component';
import { LayersPanelComponent } from '../../tools/layers/layers-panel.component';

/**
 * The editor's right side: the chosen tool's properties above, and the layers below, always shown whatever the tool
 * (as in Photoshop): the selected layer is what a tool acts on. Its inner edge is dragged, or moved from the keyboard,
 * to resize the side; the width is kept for the person where the host keeps it.
 */
@Component({
    selector: 'coolms-image-editor-side-panel',
    standalone: true,
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [PropertiesPanelComponent, LayersPanelComponent],
    host: { '[style.flex-basis.px]': 'width()', '[style.width.px]': 'width()' },
    template: `
        <div class="side__resize" role="separator" aria-orientation="vertical" tabindex="0"
             [attr.aria-label]="t('imageEditor.panel.resize')"
             [attr.aria-valuemin]="MIN" [attr.aria-valuemax]="MAX" [attr.aria-valuenow]="width()"
             (pointerdown)="startDrag($event)" (pointermove)="drag($event)"
             (pointerup)="endDrag($event)" (pointercancel)="endDrag($event)"
             (keydown)="key($event)" (dblclick)="choose(DEFAULT, true)" data-test="side-resize"></div>
        <coolms-image-editor-properties-panel class="side__properties" [filename]="filename()" />
        <section class="side__layers" aria-labelledby="ie-side-layers" data-test="layers-panel">
            <h3 id="ie-side-layers" class="side__layers-title">{{ t('imageEditor.tool.layers') }}</h3>
            <div class="side__layers-body"><coolms-image-editor-layers-panel /></div>
        </section>
    `,
    styles: [`
        :host {
            position: relative; display: flex; flex-direction: column; flex-grow: 0; flex-shrink: 0; min-height: 0;
            border-left: 1px solid var(--cms-border); background: var(--cms-surface);
        }
        .side__resize {
            position: absolute; top: 0; bottom: 0; left: -4px; width: 8px; z-index: 2; cursor: col-resize; touch-action: none;
        }
        .side__resize:hover, :host(.side--resizing) .side__resize {
            background: linear-gradient(to right, transparent 3px, var(--cms-accent) 3px, var(--cms-accent) 5px, transparent 5px);
        }
        .side__resize:focus-visible { outline: 2px solid var(--cms-accent); outline-offset: -2px; }
        .side__properties { flex: 1 1 auto; min-height: 0; overflow: auto; }
        .side__layers {
            flex: 0 0 auto; max-height: 45%; display: flex; flex-direction: column; min-height: 0;
            border-top: 1px solid var(--cms-border);
        }
        .side__layers-title { margin: 0; padding: 10px 14px; font-size: .875rem; font-weight: 600; }
        .side__layers-body { flex: 1 1 auto; min-height: 0; overflow: auto; padding: 0 14px 12px; }
    `],
})
export class SidePanelComponent {
    protected readonly t = inject(IMAGE_EDITOR_TRANSLATOR);
    private readonly store = inject(IMAGE_EDITOR_SIDE_PANEL_WIDTH, { optional: true });

    /** The image's file name, for the image's own properties. */
    readonly filename = input<string | null>(null);

    protected readonly MIN = SIDE_PANEL_MIN_WIDTH;
    protected readonly MAX = SIDE_PANEL_MAX_WIDTH;
    protected readonly DEFAULT = SIDE_PANEL_DEFAULT_WIDTH;

    readonly width = signal(clampSidePanelWidth(this.store?.load() ?? SIDE_PANEL_DEFAULT_WIDTH));

    private dragging: { pointerId: number; startX: number; startWidth: number } | null = null;

    /** A width chosen: applied, and kept for the person once final. */
    choose(width: number, final: boolean): void {
        const next = clampSidePanelWidth(width);
        this.width.set(next);
        if (final) this.store?.save(next);
    }

    protected startDrag(e: PointerEvent): void {
        if (e.button !== 0) return;
        e.preventDefault();
        this.dragging = { pointerId: e.pointerId, startX: e.clientX, startWidth: this.width() };
        (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    }

    /** Dragging the edge towards the canvas (leftwards) widens the side. */
    protected drag(e: PointerEvent): void {
        if (this.dragging === null || e.pointerId !== this.dragging.pointerId) return;
        this.choose(this.dragging.startWidth - (e.clientX - this.dragging.startX), false);
    }

    protected endDrag(e: PointerEvent): void {
        if (this.dragging === null || e.pointerId !== this.dragging.pointerId) return;
        this.dragging = null;
        (e.target as HTMLElement).releasePointerCapture?.(e.pointerId);
        this.choose(this.width(), true);
    }

    /** ArrowLeft widens, ArrowRight narrows, Home and End go to the limits, Enter gives the default back. */
    protected key(e: KeyboardEvent): void {
        const next = e.key === 'ArrowLeft' ? this.width() + SIDE_PANEL_KEY_STEP
            : e.key === 'ArrowRight' ? this.width() - SIDE_PANEL_KEY_STEP
            : e.key === 'Home' ? SIDE_PANEL_MIN_WIDTH
            : e.key === 'End' ? SIDE_PANEL_MAX_WIDTH
            : e.key === 'Enter' ? SIDE_PANEL_DEFAULT_WIDTH
            : null;
        if (next === null) return;
        e.preventDefault();
        e.stopPropagation();
        this.choose(next, true);
    }
}
