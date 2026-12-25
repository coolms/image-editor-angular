import {
    AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, OnDestroy, OnInit, ViewChild,
    inject, input, output, signal,
} from '@angular/core';
import { TopToolbarComponent }    from './top-toolbar/top-toolbar.component';
import { CanvasMountComponent }   from './canvas-mount/canvas-mount.component';
import { ToolRailComponent }      from './tool-rail/tool-rail.component';
import { SidePanelComponent } from './side-panel/side-panel.component';
import { ImageEditorStateService } from '../services/image-editor-state.service';
import { ToolRegistryService }    from '../tools/tool-registry.service';
import { CropToolComponent }      from '../tools/crop/crop-tool.component';
import { RotateToolComponent }    from '../tools/rotate/rotate-tool.component';
import { FlipToolComponent }      from '../tools/flip/flip-tool.component';
import { ResizeToolComponent }    from '../tools/resize/resize-tool.component';
import { MaskToolComponent }      from '../tools/mask/mask-tool.component';
import { SliderFilterComponent }  from '../tools/filter/slider-filter.component';
import { ToggleFilterComponent }  from '../tools/filter/toggle-filter.component';
import { ShapeToolComponent }     from '../tools/shape/shape-tool.component';
import { TextToolComponent }      from '../tools/text/text-tool.component';
import type {
    SliderFilterConfig, ToggleFilterConfig,
} from '../tools/filter/filter.types';
import type { ImageEditorEngine }  from '../engine/image-editor-engine.interface';
import { bindKeys } from '@coolms/ui-angular';
import { toolForKey } from '../core/tools';

/**
 * An editor narrower than this is laid out as on a phone. The rail and the side panel at their usual widths take 568px, so
 * under it the picture would get less room than either.
 */
const NARROW_PX = 768;

/** Lower than this, as a phone turned sideways, a narrow editor's sheet has room for a line or two of a tool. */
const LOW_PX = 480;

/**
 * Shell for the CoolMS image editor.
 *
 * Composition: top toolbar (action commands + size badge); below it the
 * tool rail on the left (the tools in their groups, with names or as
 * icons), the canvas mount (fills the remaining space), and the
 * properties panel on the right (the active tool's, or the image's own
 * when no tool is active). A tool's shortcut selects it while the editor
 * has the keyboard. In a narrow editor the picture fills the width, the
 * tools are a row at the bottom, and a tool's properties, the image's
 * details or its layers open in a sheet between the two, one at a time.
 * The footer (Save / Save as / Cancel)
 * lives in the host component so the shell can later be embedded in
 * non-dialog contexts (inline editing, side panels) where the save
 * flow looks different.
 *
 * The shell owns engine lifecycle through `ImageEditorStateService`,
 * which is provided locally so each shell instance has its own state.
 * `engineReady` fires once the image is loaded so the host can wire up
 * its save action against a known-good engine handle.
 *
 * Ordering note on `ngAfterViewInit`: the canvas-mount child uses
 * `static: true` for its container ViewChild, so by the time this
 * component's `ngAfterViewInit` runs the inner `<div #container>`
 * exists. The engine adapter is created against that element and the
 * image is loaded before `engineReady` emits -- consumers never see
 * an unloaded engine.
 */
@Component({
    selector: 'coolms-image-editor',
    standalone: true,
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [TopToolbarComponent, CanvasMountComponent, ToolRailComponent, SidePanelComponent],
    providers: [ImageEditorStateService],
    templateUrl: './coolms-image-editor.component.html',
    styleUrls: ['./coolms-image-editor.component.scss'],
})
export class CoolmsImageEditorComponent implements OnInit, AfterViewInit, OnDestroy {
    sourceUrl      = input.required<string>();
    sourceFilename = input.required<string>();

    /** Fires after the engine is created and the initial image has loaded. */
    readonly engineReady = output<ImageEditorEngine>();
    /**
     * Fires if engine creation or initial load throws.
     *
     * `failed`, not `error`: an output named after a native DOM event is
     * ambiguous in a template -- `(error)` could bind either, and which one
     * wins is not visible to whoever reads the template.
     */
    readonly failed      = output<Error>();

    protected readonly state = inject(ImageEditorStateService);
    private readonly registry = inject(ToolRegistryService);
    private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

    /** Whether the editor's own width is a phone's: the window may be wide and the editor's part of it not. */
    protected readonly narrow = signal(false);
    /** Whether its height is that of a phone turned sideways. */
    protected readonly low = signal(false);
    private sizeObserver?: ResizeObserver;

    @ViewChild(CanvasMountComponent, { static: true })
    private readonly canvasMount!: CanvasMountComponent;

    /**
     * Tracks teardown so an engine that finishes loading after the host
     * dialog has already been dismissed gets cleaned up promptly. Without
     * this guard a slow `loadImage` could leave an orphan canvas in the
     * DOM after `ngOnDestroy`.
     */
    private destroyed = false;

    constructor() {
        // Delete removes the editor's own selection and nothing else (Del in the editor deleted the file
        // under it). Bound to the editor's layer through the keyboard scope: it fires only while the editor is the
        // topmost surface, and never while the person types in a field or edits text on the canvas (fabric edits
        // text through a hidden textarea, which is a text field to the scope).
        bindKeys(event => this.onKeydown(event));

        // Register the beta.4a transform tools. The registry is
        // `providedIn: 'root'`, so registering here is idempotent across
        // multiple shell instances -- re-registering an id replaces the
        // existing entry, and metadata is identical between instances.
        const registry = this.registry;
        registry.register({
            id:        'crop',
            labelKey:  'imageEditor.tool.crop',
            icon:      'bi-crop',
            group:     'transform',
            order:     10,
            shortcut:  'c',
            component: CropToolComponent,
        });
        registry.register({
            id:        'rotate',
            labelKey:  'imageEditor.tool.rotate',
            icon:      'bi-arrow-clockwise',
            group:     'transform',
            order:     20,
            shortcut:  'r',
            component: RotateToolComponent,
        });
        registry.register({
            id:        'flip',
            labelKey:  'imageEditor.tool.flip',
            icon:      'bi-symmetry-horizontal',
            group:     'transform',
            order:     30,
            shortcut:  'f',
            component: FlipToolComponent,
        });
        // beta.4c: Resize joins the Transform group. Sits last because
        // it changes the canvas baseline, which crop/rotate/flip
        // operations are usually run against rather than after.
        registry.register({
            id:        'resize',
            labelKey:  'imageEditor.tool.resize',
            icon:      'bi-aspect-ratio',
            group:     'transform',
            order:     40,
            shortcut:  'i',
            component: ResizeToolComponent,
        });
        // C.1c: Mask clips the selected layer (or the base image) to a
        // shape. Sits last in Transform -- it's applied over whatever
        // crop / rotate / resize produced.
        registry.register({
            id:        'mask',
            labelKey:  'imageEditor.tool.mask',
            icon:      'bi-mask',
            group:     'transform',
            order:     50,
            shortcut:  'm',
            component: MaskToolComponent,
        });

        // C.1: Insert group (shapes + text as annotation layers) and a
        // Layers panel for the object stack.
        registry.register({
            id:        'shape',
            labelKey:  'imageEditor.tool.shape',
            // `bi-shapes` does not exist. Bootstrap Icons has no generic
            // shapes glyph, and a class naming no icon renders nothing at
            // all -- the button kept its label and lost its picture, with no
            // error anywhere. `bi-pentagon` is a shape that is NOT one of the
            // five this tool inserts (rect, ellipse, triangle, line, arrow),
            // so it reads as the group rather than as one of its members.
            icon:      'bi-pentagon',
            group:     'insert',
            order:     10,
            shortcut:  'u',
            component: ShapeToolComponent,
        });
        registry.register({
            id:        'text',
            labelKey:  'imageEditor.tool.text',
            icon:      'bi-fonts',
            group:     'insert',
            order:     20,
            shortcut:  't',
            component: TextToolComponent,
        });

        // beta.4b: Filter tools. The shared SliderFilterComponent and
        // ToggleFilterComponent classes back every filter -- only the
        // `config` input differs. ToolMetadata's `inputs` map carries
        // the per-filter config, which the right-sidebar pipes
        // through `NgComponentOutlet`'s `inputs` binding.
        const sliderFilters: SliderFilterConfig[] = [
            { type: 'slider', filterName: 'brightness', label: 'Brightness',
              icon: 'bi-sun', min: -1, max: 1, step: 0.05,
              default: 0, paramKey: 'brightness' },
            { type: 'slider', filterName: 'contrast', label: 'Contrast',
              icon: 'bi-circle-half', min: -1, max: 1, step: 0.05,
              default: 0, paramKey: 'contrast' },
            { type: 'slider', filterName: 'saturation', label: 'Saturation',
              icon: 'bi-droplet-half', min: -1, max: 1, step: 0.05,
              default: 0, paramKey: 'saturation' },
            { type: 'slider', filterName: 'blur', label: 'Blur',
              icon: 'bi-cloud', min: 0, max: 1, step: 0.02,
              default: 0, paramKey: 'blur' },
        ];
        for (const [index, config] of sliderFilters.entries()) {
            registry.register({
                id:        `filter-${config.filterName}`,
                labelKey:  `imageEditor.tool.filter-${config.filterName}`,
                icon:      config.icon,
                group:     'filter',
                order:     10 + index,
                component: SliderFilterComponent,
                inputs:    { config },
            });
        }

        const toggleFilters: ToggleFilterConfig[] = [
            { type: 'toggle', filterName: 'sepia',     label: 'Sepia',     icon: 'bi-palette'      },
            { type: 'toggle', filterName: 'grayscale', label: 'Grayscale', icon: 'bi-palette-fill' },
            { type: 'toggle', filterName: 'sharpen',   label: 'Sharpen',   icon: 'bi-stars'        },
        ];
        for (const [index, config] of toggleFilters.entries()) {
            registry.register({
                id:        `filter-${config.filterName}`,
                labelKey:  `imageEditor.tool.filter-${config.filterName}`,
                icon:      config.icon,
                group:     'filter',
                order:     50 + index,
                component: ToggleFilterComponent,
                inputs:    { config },
            });
        }
    }

    /**
     * Public escape hatch the host calls before `engine.export()` to
     * make sure no tool is mid-edit (e.g., user forgot to Apply a
     * crop). Setting `activeTool` to `null` destroys the properties
     * component, whose `ngOnDestroy` runs the tool's deactivation
     * (e.g., `exitCropMode()`) -- so the export captures clean canvas
     * pixels with no overlay. A slider's change not applied yet stays on the
     * picture, which is saved with it.
     *
     * The adapter's `exportDataUrl()` also defensively calls
     * `stopDrawingMode()`, but doing it here too makes the
     * higher-level intent obvious in the host's save flow.
     */
    deactivateActiveTool(): void {
        this.state.closeToolForSave();
    }

    /**
     * Public hook the host calls after an intentional dialog size
     * change (fullscreen toggle). Delegates to the canvas mount which
     * re-syncs the fabric canvas dimensions, recalculates fit zoom,
     * and re-applies it so the image stays centred. The
     * ResizeObserver inside canvas-mount stays conservative for
     * casual window resizes (preserves manual zoom).
     */
    refit(): void {
        this.canvasMount.refit();
    }

    ngOnInit(): void {
        const measure = (): void => {
            const { clientWidth: width, clientHeight: height } = this.host.nativeElement;
            // No width is an editor not laid out yet, or hidden: it says nothing about the screen.
            if (width > 0) this.narrow.set(width < NARROW_PX);
            if (height > 0) this.low.set(height < LOW_PX);
        };
        measure();
        if (typeof ResizeObserver === 'undefined') return;
        this.sizeObserver = new ResizeObserver(measure);
        this.sizeObserver.observe(this.host.nativeElement);
    }

    async ngAfterViewInit(): Promise<void> {
        const container = this.canvasMount.getContainerElement();

        try {
            await this.state.initializeEngine(
                container,
                this.sourceUrl(),
                this.sourceFilename(),
            );

            if (this.destroyed) {
                this.state.destroyEngine();
                return;
            }

            const engine = this.state.engine();
            if (engine !== null) {
                this.engineReady.emit(engine);
            }
        } catch (err) {
            this.failed.emit(err instanceof Error ? err : new Error(String(err)));
        }
    }

    /**
     * Delete on the selected shape or text layer removes it (one undoable step, as the Layers panel's delete). With
     * nothing selected, or the base image selected, it does nothing. True when it removed a layer.
     */
    onKeydown(event: KeyboardEvent): boolean {
        // A tool's shortcut selects it, or closes it when it is the active one -- on the editor's layer only, and
        // never from a field (the keyboard scope keeps a focused field's keys for it).
        const tool = toolForKey(this.registry.tools(), event);
        if (tool !== null) {
            if (!this.state.isReady()) return false;
            this.state.setActiveTool(this.state.activeTool() === tool.id ? null : tool.id);
            return true;
        }
        if (event.key !== 'Delete') return false;
        const engine = this.state.engine();
        const id = engine?.getActiveLayerId() ?? null;
        if (engine === null || id === null) return false;
        const layer = this.state.layers().find(l => l.id === id);
        if (layer === undefined || layer.locked) return false;
        engine.removeLayer(id);
        return true;
    }

    ngOnDestroy(): void {
        this.destroyed = true;
        this.sizeObserver?.disconnect();
        this.state.destroyEngine();
    }
}
