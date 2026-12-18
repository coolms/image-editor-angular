/**
 * @coolms/image-editor -- public surface.
 *
 * Consumers (UI shells, smoke tests, future tools) import from
 * `@coolms/image-editor` only. The barrel keeps the internal file
 * layout reorganisable without breaking downstream imports.
 *
 * surface: engine + types + shell components + CDK Dialog
 * host. Tools land iteratively in beta.4.
 */

// Engine contract + reference adapter
export type { ImageEditorEngine } from './engine/image-editor-engine.interface';
export { FabricEngineAdapter } from './engine/fabric-engine.adapter';

// Event surface
export type {
    EngineEvents,
    EngineEventType,
    EngineEventHandler,
} from './engine/engine-events';

// Geometry primitives
export type { Point, Size, Rect, Bounds } from './types/geometry.types';

// Annotation-authoring seams (geometry over the image, e.g. ImageMap regions)
export type { ShapeGeometry, AnnotationShapeOptions } from './types/layer.types';

// Filter contract
export type { FilterName, FilterParams } from './types/filter.types';

// Engine construction options
export type { EngineOptions } from './types/engine-options.types';

// Shell components (beta.3)
export { CoolmsImageEditorComponent } from './components/coolms-image-editor.component';
export { ImageEditorStateService, type EditorState } from './services/image-editor-state.service';

// The host's seams: the editor's text (a translator in front of the base catalogue) and where the rail's mode is
// remembered. The tools and text as data, framework-free.
export {
    IMAGE_EDITOR_TRANSLATOR,
    IMAGE_EDITOR_RAIL_MODE,
    sessionRailModeStore,
    type RailModeStore,
} from './services/image-editor-host-ports';
// Where the side panel's width is kept for the person, and its limits.
export {
    IMAGE_EDITOR_SIDE_PANEL_WIDTH,
    SIDE_PANEL_DEFAULT_WIDTH,
    SIDE_PANEL_MIN_WIDTH,
    SIDE_PANEL_MAX_WIDTH,
    type SidePanelWidthStore,
} from './components/side-panel/panel-width';
export { IMAGE_EDITOR_MESSAGES, baseTranslator, catalogueTranslator, type Translator } from './core/messages';
export { railModeFrom, DEFAULT_RAIL_MODE, type RailMode, type ToolDefinition, type ToolGroup } from './core/tools';

// CDK Dialog host (beta.3)
export { CoolmsImageEditorHostComponent, IMAGE_EDITOR_MIMES, hostData } from './host/coolms-image-editor-host.component';
export type {
    CoolmsImageEditorHostData,
    CoolmsImageEditorHostResult,
} from './host/coolms-image-editor-host.types';
