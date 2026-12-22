# @coolms/image-editor-angular

Modern image editor for CoolMS. Built on fabric.js v6 via a
custom `FabricEngineAdapter`, wrapped by a CoolMS-native UI shell.

## Tests

This package has no test runner of its own: in this repository typecheck, lint and build guard it. Its spec files
run in the admin suite of [coolms/theme-admin](https://github.com/coolms/theme-admin), which compiles this package
from source, so a change here is tested there.

## Status

A pre-release: the shape is still moving and it carries no compatibility promise. The shell (top toolbar, tool rail,
canvas mount, properties panel) drives every editing operation through the engine API, and the save flow works with
the Media Library and the VFS file manager: open an image asset (or any VFS image file), edit, Save (overwrite) or
Save as new, and the source surface shows the change once its thumbnail is made again.

## Features

### Editing tools

**Transform** (4 tools):
- **Crop**: interactive cropzone overlay built from a fabric `Rect`
  with corner controls; aspect ratio presets (Free, 1:1, 4:3, 16:9,
  3:2). Apply uses the bake-and-replace strategy: the image
  is rendered with its current rotation/flip/filters into a canvas
  at the bounding-box dimensions, the cropped sub-region is
  extracted, and the FabricImage is replaced. The cropped output
  is always axis-aligned regardless of how the image was rotated
  when the user drew the crop overlay.
- **Rotate**: preset buttons (90 degrees clockwise, 90 degrees anticlockwise, 180 degrees) for instant
  commits; free-rotation slider live-bound to the image's actual
  angle (drag rotates in real time, single undo entry per drag
  session)
- **Flip**: horizontal and vertical toggles. Button highlights
  read from `state.imageFlipX/Y` so they stay accurate after
  mouse-driven manipulations and undo/redo
- **Resize**: width and height numeric inputs with aspect lock,
  live-synced to the visually-current dimensions (mouse-scaling on
  the canvas updates the inputs in real time, until the user starts
  typing). Apply commits a real image-data resize via fabric's
  `toCanvasElement` round-trip (rotation, flip, filters all baked
  into the new pixel data)

**Filters** (7 tools):
- **Brightness, Contrast, Saturation**: sliders, range -1..1
- **Blur**: slider, range 0..1
- **Sepia, Grayscale, Sharpen**: toggles, parameter-less

Slider filters live-preview during drag with a coalesced
`undo -> applyFilter` cycle so the undo stack stays at one entry per
preview session. `clearRedoStack()` on commit prevents stale preview
entries from leaking into the redo stack.

**Insert** (3 tools):
- **Shapes**: rectangle, ellipse, triangle, line and arrow, each
  added as its own fabric object with solid, linear-gradient or
  radial-gradient fill, stroke width and colour
- **Text**: editable text layers with font, size, weight and colour
- **Mask**: shape masks applied to the image

**Layers**: the object stack for everything Insert adds: select,
reorder, and remove without disturbing the underlying image.

### Top toolbar

- **Undo** / **Redo**: bound to engine history events. The custom
  command stack records one entry per logical
  operation; mouse manipulations and sidebar-driven changes both
  push commands through the same path.
- **Reset**: re-loads the original image and applies fit-to-viewport
  zoom centred. Identity viewport transform is restored so the next
  fit calculation lands the image at the viewport centre regardless
  of where the user had zoomed/panned.
- **Zoom out** / **Zoom %** / **Zoom in**: viewport zoom only,
  clamped 5%..1000% with a 1.25x step. Click the percentage to jump
  to fit. **Ctrl+wheel** (Cmd+wheel on Mac, also covers trackpad
  pinch) zooms with a 1.1x factor anchored at canvas centre.
  Viewport zoom does not affect saved bytes (pure fabric viewport
  transform).
- **Hand tool**: pan the canvas with mouse drag. Single click
  toggles on, second click toggles off. While active, fabric's
  selection and hit-testing are disabled so a drag on empty canvas
  always pans rather than drawing a marquee.
- **Dimensions badge**: current image size in natural pixels.

### Direct mouse manipulation

Click the image to select it; fabric's corner controls render at
the image edges. Drag a corner to scale, the rotation handle
(top-centre) to rotate, or the body to move. On `mouseup` the
adapter pushes a single transform command spanning the entire
gesture, so undo reverts the whole drag in one step rather than
per-pixel. The sidebar tool inputs (Rotate slider, Resize
width/height) live-sync to the image's transform via the
`imageTransformed` event, they reflect mouse-driven changes in
real time, and changes from the sidebar drive the canvas the same
way. Both paths are authoritative; they cannot drift.

### Canvas frame

A thin orange rectangle (`rgba(245, 166, 35, 0.5)`) tracks the
image bounds as a visual hint of the image extent against the dark
canvas background. The frame mirrors the image's `angle / scaleX /
scaleY / flipX / flipY` so it follows rotation and flip natively;
`strokeWidth = 2 / zoom` keeps the visible stroke at a constant 1
visual pixel regardless of viewport zoom. It is `excludeFromExport:
true`, hidden during crop mode (so the dashed cropzone is the only
visible rectangle), and never reaches the saved bytes, the export
path renders only the FabricImage object.

### Save flow

- **Save**: overwrite the original asset (with confirmation dialog)
- **Save as...**: create a new asset with editable filename
  (default `{stem}-edited{ext}`)
- **Cancel**: close without changes

The host calls `shell.deactivateActiveTool()` immediately before
`engine.export()` so any mid-edit tool (most importantly the
cropper, which renders a fabric overlay) cleans up before pixels
are read. Export uses fabric v6's `image.toBlob({format, quality})`
and `image.toDataURL` directly, they render only the FabricImage
object, so the canvas frame and any leftover overlay are never in
the output regardless of `excludeFromExport`.

## Architecture

Three layers, separated for swappability:

```
   UI shell  -->  ImageEditorEngine  -->  FabricEngineAdapter  -->  fabric.js v6
                  (interface)             (this package)             (npm peer dep)
```

1. **UI shell**: `<coolms-image-editor>` host component: a top
   toolbar, then the tool rail on the left, the canvas mount, and the
   properties panel on the right. Tools register themselves into a
   `ToolRegistryService` with a definition from `src/core/` (name key,
   icon, group, order, shortcut) and the component that shows their
   properties; the panel uses `NgComponentOutlet` with `inputs` to
   render the active tool's, or the image's own when no tool is
   active. The rail draws the tools with their names or as icons;
   the host remembers which (`IMAGE_EDITOR_RAIL_MODE`). The editor's
   text goes through `IMAGE_EDITOR_TRANSLATOR`, which falls back to
   the base catalogue (`IMAGE_EDITOR_MESSAGES`). `src/core/` imports
   no framework, so a React host uses the same tools and text.
2. **Engine adapter**: `FabricEngineAdapter` implements
   `ImageEditorEngine`. Owns canvas dimensions (no vendor CSS
   auto-fit layer), normalises the public API (lowercase filter
   names, `imageTransformed` event for bidirectional sync, single
   `setCanvasDimensions` for viewport-driven resizing), maintains
   a custom undo / redo command stack, and bumps fabric's filter
   `textureSize` config to fit images larger than 4096 px before
   the first WebGL filter pass.
3. **fabric.js v6** (vendor, MIT), canvas rendering (`Canvas`),
   image object (`FabricImage`), interactive controls (corner /
   rotation handles), filter pipeline (WebGL backend with Canvas2D
   fallback). Imported via `from 'fabric/es'` for tree-shaking.

### Why an adapter

- **Lazy loading**: the editor module is split into its own lazy
  chunk and only loaded when the user opens the dialog.
- **Stable API**: lowercase filter names; `imageTransformed` event
  abstracts mouse vs sidebar origin; viewport zoom semantics
  (clamped, anchored at canvas centre) live in one place. Vendor
  renames or replacement don't leak to the shell.
- **The engine can be replaced**: the UI shell and the tool components speak only to
  `ImageEditorEngine`, so another engine needs a new adapter and nothing else.

### Filter conventions

Public API uses lowercase names ('brightness') and normalised
ranges (see `src/types/filter.types.ts`). The adapter maps them to
fabric `BaseFilter` classes (`Brightness`, `Contrast`, etc.).
Sharpen resolves to a stock `Convolute` filter constructed with
the canonical 3x3 sharpen kernel `[0,-1,0,-1,5,-1,0,-1,0]`, with no
extension to import.

The adapter calls `ensureFilterBackendFitsImage(image)` before each
`applyFilters` invocation. If the image's longest dimension exceeds
`config.textureSize` (default 4096), `textureSize` is bumped to the
next power of two (capped at 16384) and the filter backend is
re-initialised. Without this, fabric's WebGL filter pipeline
allocates a tile-sized GL canvas that's too small for the image,
leaving pixels past the tile boundary un-rendered (the right-edge
crop bug this surfaced). The factory's `WebGLProbe`
falls back to `Canvas2dFilterBackend` automatically if the GPU
can't support the new size.

## Canvas vs Image semantics

The editor uses a **transform-the-image** model rather than the
Photoshop-style separate-canvas model.

- The **image** is the document. Crop, resize, rotate, flip, and
  filters all mutate the image's pixels or its transform state.
- The **canvas** is a viewport. It is sized to the host container
  via `engine.setCanvasDimensions(viewport)` and only exists to
  display the image; it has no independent dimensions, no
  background colour, no separate save-bounds.
- **Save** outputs the current image with all transforms applied
  (`image.toBlob` / `image.toDataURL`). What you see is what gets
  saved; nothing outside the image bounds is ever in the output.

Practical consequences:

- An image cannot be moved relative to a canvas, because the
  canvas is the viewport, not a separate workspace.
- Crop bakes rotation, flip, and prior crops into the new pixel
  data, then drops the transform state back to identity. The
  cropped output is always axis-aligned regardless of how the
  image was rotated when the user drew the crop overlay.
- Rotation is reversible (undo / redo) until the next crop, after
  which the rotated pixels become part of the image content.
- Viewport zoom is purely visual and never affects saved bytes.

A true Photoshop canvas model (fixed-size workspace, image as a
positioned layer, separate Canvas Size / Image Size / Trim tools)
is deferred to. It is significant scope and only worth
building if the editor becomes a distributable product. For
complex multi-layer compositions today, recommend a dedicated
desktop tool.

## Usage

### As a CDK Dialog (the primary integration path)

```typescript
import { Dialog } from '@angular/cdk/dialog';
import { firstValueFrom } from 'rxjs';
import {
    CoolmsImageEditorHostComponent,
    type CoolmsImageEditorHostData,
    type CoolmsImageEditorHostResult,
} from '@coolms/image-editor-angular';

const data: CoolmsImageEditorHostData = {
    asset: {
        uuid:        '...',                  // MediaAsset.id
        originalUrl: '/media/photo.jpg',
        filename:    'photo.jpg',
        mimeType:    'image/jpeg',
        dimensions:  { width: 1920, height: 1080 },
    },
};

const dialogRef = dialog.open<CoolmsImageEditorHostResult, CoolmsImageEditorHostData>(
    CoolmsImageEditorHostComponent,
    {
        data,
        backdropClass: 'cdk-overlay-dark-backdrop',
        disableClose:  true,
    },
);

const result = await firstValueFrom(dialogRef.closed);
if (result?.kind === 'saved') {
    // result.mode is 'overwrite' or 'save_as_new'
    // result.assetUuid is the resulting MediaAsset id
}
```

### Direct engine use (for embedding outside a CDK Dialog)

```typescript
import { FabricEngineAdapter, type ImageEditorEngine } from '@coolms/image-editor-angular';

const engine: ImageEditorEngine = await FabricEngineAdapter.create({
    container: document.querySelector('#editor')!,
});

// Size the canvas backstore + display to your viewport. The adapter
// owns canvas dimensions; without this call the canvas defaults to
// the container's `clientWidth/Height` at construction time.
engine.setCanvasDimensions({ width: 1200, height: 800 });

await engine.loadImage('https://example.com/photo.jpg');
await engine.applyFilter('brightness', { brightness: 0.2 });
await engine.crop({ x: 100, y: 50, width: 800, height: 600 });
await engine.rotate(90);

// Fit-to-viewport zoom (with a 5 % margin around image edges)
const fit = engine.getFitZoom({ width: 1200, height: 800 });
engine.setZoom(fit);

const blob = await engine.export('jpeg', 0.92);

engine.on('historyStateChanged', ({ canUndo, canRedo }) => {
    // wire your own undo / redo buttons
});

engine.on('imageTransformed', t => {
    // mirror to your own sidebar: angle, scaleX/Y, flipX/Y, left, top
    // t.source is 'mouse' (corner-handle drag) or 'sidebar' (engine.rotate / engine.flip / etc.)
});

engine.destroy();
```

## Theming

Every component in the package styles itself through CMS CSS
variables (`--cms-surface`, `--cms-text`, `--cms-accent`,
`--cms-border`, `--cms-canvas-bg`, `--cms-overlay-scrim`, etc.)
defined in the host project's `src/styles.scss`. There is no
per-component colour configuration and no theme prop, the editor
follows whatever the host theme dictates.

When the host project ships a CMS-wide light/dark switch later
(flipping the values of those variables at the `:root`), the editor
reflects the new theme immediately on the next render. No remount,
no `theme` config object to keep in sync.

Two intentionally hard-coded values exist:
- `#ffffff` text on `--cms-overlay-scrim`. The scrim is dark by
  design (legibility over the canvas during loading / saving), so
  the contrast pair is fixed.
- `rgba(245, 166, 35, .15)` focus-ring shadow on the resize tool's
  numeric inputs. Matches the project's existing focus-ring pattern
  (used by `.cms-input`, `.form-control`, etc.); promote together
  if a `--cms-accent-focus-ring` token lands at the project level.

## Browser compatibility

- Chrome, Firefox, Edge, Safari (modern, evergreen)
- WebGL preferred. fabric's `getFilterBackend` factory falls back
  to `Canvas2dFilterBackend` automatically when WebGL is unavailable
  or when the requested `textureSize` exceeds `MAX_TEXTURE_SIZE`.
- Recommended at least 4 GB RAM for images larger than 4096 px on the
  long edge (the WebGL tile bumps to 8192 for those).
- Report a browser-specific issue against the engine adapter, not the UI shell.

## Licence

MIT. The runtime peer dependency `fabric` is also MIT.
See `ATTRIBUTION.md` for the full vendor acknowledgement chain.
