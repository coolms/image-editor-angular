import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { IMAGE_EDITOR_TRANSLATOR } from '../../services/image-editor-host-ports';
import {
    IMAGE_EDITOR_SIDE_PANEL_WIDTH, SIDE_PANEL_DEFAULT_WIDTH, SIDE_PANEL_KEY_STEP, SIDE_PANEL_MAX_WIDTH,
    SIDE_PANEL_MIN_WIDTH, clampSidePanelWidth,
} from './panel-width';
import { ImageEditorStateService } from '../../services/image-editor-state.service';
import { PropertiesPanelComponent } from '../properties-panel/properties-panel.component';
import { LayersPanelComponent } from '../../tools/layers/layers-panel.component';

/**
 * The editor's right side: the chosen tool's properties above, and the layers below, always shown whatever the tool
 * (as in Photoshop): the selected layer is what a tool acts on. Its inner edge is dragged, or moved from the keyboard,
 * to resize the side; the width is kept for the person where the host keeps it.
 *
 * In a narrow editor it is a sheet between the picture and the row of tools: one of the tool's properties, the image's
 * details and the layers at a time, as high as it needs up to under half of the editor, and none of it when nothing is
 * open. The picture gets the rest and is fitted into it, so it is whole while a tool changes it.
 */
@Component({
    selector: 'coolms-image-editor-side-panel',
    standalone: true,
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [PropertiesPanelComponent, LayersPanelComponent],
    host: {
        '[style.flex-basis.px]': 'narrow() ? null : width()',
        '[style.width.px]': 'narrow() ? null : width()',
        '[class.side--sheet]': 'narrow()',
        '[class.side--low]': 'narrow() && low()',
        '[class.side--shut]': 'narrow() && shown() === null',
    },
    template: `
        @if (!narrow()) {
        <div class="side__resize" role="separator" aria-orientation="vertical" tabindex="0"
             [attr.aria-label]="t('imageEditor.panel.resize')"
             [attr.aria-valuemin]="MIN" [attr.aria-valuemax]="MAX" [attr.aria-valuenow]="width()"
             (pointerdown)="startDrag($event)" (pointermove)="drag($event)"
             (pointerup)="endDrag($event)" (pointercancel)="endDrag($event)"
             (keydown)="key($event)" (dblclick)="choose(DEFAULT, true)" data-test="side-resize"></div>
        }
        @if (!narrow() || shown() === 'tool' || shown() === 'details') {
        <coolms-image-editor-properties-panel class="side__properties" [filename]="filename()" [sheet]="narrow()" />
        }
        @if (!narrow() || shown() === 'layers') {
        <section class="side__layers" aria-labelledby="ie-side-layers" data-test="layers-panel">
            <div class="side__layers-header">
                <h3 id="ie-side-layers" class="side__layers-title">{{ t('imageEditor.tool.layers') }}</h3>
                @if (narrow()) {
                <button type="button" class="side__close" [attr.aria-label]="t('imageEditor.panel.close')"
                        [title]="t('imageEditor.panel.close')" (click)="state.setActiveTool(null)" data-test="layers-close">
                    <i class="bi bi-x-lg" aria-hidden="true"></i>
                </button>
                }
            </div>
            <div class="side__layers-body"><coolms-image-editor-layers-panel /></div>
        </section>
        }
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
        .side__layers-header { display: flex; align-items: center; justify-content: space-between; }
        .side__layers-title { margin: 0; padding: 10px 14px; font-size: .875rem; font-weight: 600; }
        .side__layers-body { flex: 1 1 auto; min-height: 0; overflow: auto; padding: 0 14px 12px; }
        .side__close {
            width: 40px; height: 40px; border: none; background: transparent; color: var(--cms-text-muted); cursor: pointer;
        }
        .side__close:focus-visible { outline: 2px solid var(--cms-focus-ring, #7c4d00); outline-offset: -2px; }
        :host(.side--sheet) {
            flex: 0 0 auto; max-height: 45%; border-left: 0; border-top: 1px solid var(--cms-border);
        }
        :host(.side--shut) { display: none; }
        :host(.side--sheet) .side__layers { flex: 1 1 auto; max-height: none; border-top: 0; }
        /* A finger's size for what is pressed, and letters a phone does not zoom the page for when a field is entered. */
        :host(.side--sheet) ::ng-deep button { min-height: 40px; }
        :host(.side--sheet) ::ng-deep .properties-panel__close { min-width: 40px; }
        :host(.side--sheet) ::ng-deep .icon-btn { min-width: 36px; }
        :host(.side--sheet) ::ng-deep .properties-panel__header { padding: 2px 4px 2px 14px; min-height: 44px; }
        :host(.side--sheet) ::ng-deep :is(input[type=number], input[type=text], select, textarea) { font-size: 16px; }
        /* What ends a tool's work stays in sight: at the sheet's lower edge, its shadow over the room below it. */
        :host(.side--sheet) ::ng-deep :is(.crop-tool__actions, .resize-tool__actions, .slider-filter__actions) {
            position: sticky; bottom: 0; z-index: 1; background: var(--cms-surface); box-shadow: 0 14px 0 var(--cms-surface);
        }
        /* In a low sheet it would lie over the tool itself: there it stands in the title's row, beside the close button. */
        :host(.side--low) ::ng-deep :is(.crop-tool__actions, .resize-tool__actions, .slider-filter__actions) {
            position: absolute; top: 2px; right: 48px; bottom: auto; padding: 0; border: 0; box-shadow: none;
        }
    `],
})
export class SidePanelComponent {
    protected readonly t = inject(IMAGE_EDITOR_TRANSLATOR);
    protected readonly state = inject(ImageEditorStateService);
    private readonly store = inject(IMAGE_EDITOR_SIDE_PANEL_WIDTH, { optional: true });

    /** The image's file name, for the image's own properties. */
    readonly filename = input<string>('');
    /** The editor is as narrow as a phone: the side is a sheet. */
    readonly narrow = input(false);
    /** The editor is as low as a phone turned sideways. */
    readonly low = input(false);

    /** What the sheet shows: the tool in use, or what the row's end opened; null when nothing is open. */
    protected readonly shown = computed(() => (this.state.activeTool() !== null ? 'tool' : this.state.sheetPanel()));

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
