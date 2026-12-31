# Changelog

All notable changes to `@coolms/image-editor-angular` are recorded here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

This file starts at the version named below, which is what the registry
currently serves. Earlier alphas are deliberately not reconstructed: entries are written
in the same commit as the work they describe, and inventing the ones that
predate this file would be a worse record than not having them.

## Unreleased

- **The tools stand on tabs, as in the document and the spreadsheet editor**: Home with Undo, Redo, what changes the whole
  picture, the hand and Reset; Insert; Filters. The row of the chosen tab is one row, and what has no room opens from "..."
  with its name. They stood in a bar above and a rail at the left, and the picture has the rail's width now. A tool's
  properties and the layers stay at the right.
- **The zoom is the bottom bar of the other editors**: the picture's size at its start, the zoom with Fit at its end.
- **On a phone the names of the tabs are at the bottom** and the tools a row that scrolls sideways; Details and Layers are on
  a View tab.
- Needs `@coolms/core-angular`, which has `cms-toolbar-tabs` and `cms-editor-statusbar`. `IMAGE_EDITOR_RAIL_MODE` is
  read by nothing any more and will go.
- **The Save as window stays closed after Enter**: the key press that closed it no longer goes on to the button that had
  opened it.
- **Save as names the file it was made from**: the write of the new image carries `copyOf`, the id of the file or of the
  media asset that was open. A server that does not know the field passes over it.
  Where the read of the picture says which file it was, that one is named: another may have come to the same path since the
  list was drawn.
- **Typing in a text on the picture is an edit**: words typed where the text stands were no step of the history. Undo took
  the whole text away, and after a save they counted as saved: closing asked nothing, and a page offered no Save.
- **A slider's change stays on the picture it was saved with**: moved and not applied, it went into the file, and then off
  the screen, so the next save lost it.
- **Nothing is taken as saved that was not**: while a save is on its way the tools take no key either. An edit made all the
  same stays unsaved, and a page that holds the editor is told so when it goes back to editing. Typing that a save ends is
  in the saved picture, and is not said to the page as a change made after it.
- **The editor on a phone: the picture fills the width, the tools are a row of icons at the bottom, and what they open
  is a sheet above the row** (an editor narrower than 768px, whatever the window). The row scrolls sideways; at its end
  stand Details (size, format, layers, Reset) and Layers. The sheet shows one thing at a time, with Apply always in
  sight, takes at most 45% of the height, and the picture is fitted into the rest, whole while a tool changes it.
  Turning the phone keeps the tool in use. As a dialog, the editor takes the whole of a phone's screen.
- **The Hand tool moves the view with one finger**: on a touch screen it did nothing.
- **Shapes, text and the crop frame stay where they were put on the picture when the editor changes its size** (the window,
  the side panel's edge): only the picture was moved to the new middle, so everything drawn on it stood beside its place by
  half of the change, and was saved there; a step undone afterwards put things back to where they had been in the old size.
  Now nothing on the canvas moves, the view does. A view zoomed by hand keeps its middle instead of returning to the
  picture's.
- **What was done before a crop or a resize can be undone again**: undoing the crop put a copy of the picture on the canvas,
  so undoing the turn, flip, filter or move before it changed nothing, and a picture that had been dragged came back in the
  middle, beside the shapes on it. Undo and redo put back the very picture that was there.
- **The picture stays in the list of layers after a crop or a resize**, and one that is hidden or see-through at that moment
  keeps its pixels: it was cut to an empty picture.
- **Two fingers zoom the picture, not the page; a double tap goes from fitted to 100% and back**: the point between the fingers stays between them, and the tapped point stays under the finger. One finger stays the canvas's own. The canvas takes no browser gesture of its own (`touch-action: none`).
- **A picture fits its area until the person zooms**: a fit worked out while the area was still being laid out (a dialog opening, a phone's first frame) is redone when the area takes its real size, so a phone photo no longer opens at 5% in the middle of the canvas. A zoom the person chose (a zoom button, the wheel, a pinch) is kept on a resize, as before; Reset and the "%" button return to fitting.
- **The image editor fills the page it is drawn in**: hosted, it has no width or height cap of its own (the dialog's
  1600 x 900 is the dialog's alone), so a wide page leaves no strip beside it.

- **An image is drawn from a `data:` address**, not a `blob:` one: a page whose policy allows images from `'self' data:`
  alone (the Workspace's editors page) showed the editor without its picture.

- **The image editor can be drawn in a host page** (`EDITOR_HOST`), as the document and spreadsheet editors are: the page's bar
  names the file and saves it over the version it opened; read only, the tools are put away. Given the file's node, it reads and
  saves it as File System's dialog does.

## 2.0.0-alpha.4 -- 2026-10-22

### Added

- **A tool rail on the left and a properties panel on the right.** The rail
  draws the tools in their groups (Transform, Insert, Filters, Layers), with
  their names or as icons whose names and shortcuts are tooltips; the
  person switches at its foot, and the host remembers the choice through
  `IMAGE_EDITOR_RAIL_MODE` (for this page load when it provides none). The
  active tool is always scrolled into view. The panel shows the active
  tool's properties under its name, or, with no tool, the image's own: its
  size, its format and how many layers it has.
- **Each tool has a shortcut**: C crop, R rotate, F flip, I resize, M mask,
  U shapes, T text, L layers. A tool's key selects it and, when it is the
  active one, closes it; only while the editor has the keyboard, never from a
  field, and never with Ctrl, Alt or Meta.
- **The editor's text goes through keys.** `IMAGE_EDITOR_TRANSLATOR` answers
  them; without a host translator the base catalogue's English does
  (`IMAGE_EDITOR_MESSAGES`), and `catalogueTranslator()` puts a host's
  catalogue in front of it, never showing a key or an empty label for a
  message it lacks or holds blank.
- **`src/core/` holds the tools and the text as data, with no framework**, so
  a React host uses them as they are; a lint rule refuses any import there
  from outside it, and any package at all.
- Delete acts on the editor's own selection: it removes the selected shape or
  text layer, and does nothing when nothing, or the base image, is selected.
  It is bound to the editor's own layer through the keyboard scope, so it never
  reaches a page beneath the editor. Needs `@coolms/ui-angular` 2.0.0-alpha.4.
- A save names the version it opened (`If-Match`): when the image changed
  meanwhile (412) or was deleted (404), the editor says so and offers Save as,
  never writing over the newer file or making the deleted one again; a change
  made elsewhere is said at once, through the host's `VFS_NODE_WATCH`. Needs
  `@coolms/ui-angular` with `VFS_NODE_WATCH`.
- Declares `bugs` so a page imported from this package, and the catalogue,
  know where a correction is filed. The registry filled the gap from GitHub when
  the manifest was silent; the declared field is the one that holds on any
  registry.

### Changed

- **Breaking: `engines.node` names exactly the Node lines CI runs.** It moves from
  `^22.22.3 || ^24.15.0 || >=26` to `^22.22.3 || ^24.15.0 || ^26.0.0`: Node 27
  and later are not declared until CI runs them. Within each line the floor is
  the highest one any package in the lockfile declares. CI checks both, from
  the matrix and the lockfile. The published code does not change.

- The right sidebar is gone: tools are picked on the rail and their properties
  shown in the panel. A tool registers a name key, a group, an order and a
  shortcut instead of a label and a category.
- The version an overwrite names is the version of the pixels the editor
  opened: the host reads the file's bytes and takes their version from the
  same response (its `ETag`). The listing's version, a separate and earlier
  read, is no longer part of the VFS host data (`node.version` is removed). A
  file changed between the listing and the open is edited as it is now, and
  bytes served from a cache name their own older version, so saving them over
  the newer file is refused. A read that names no version leaves Save off;
  Save as still works.
- The same for a media asset: given `asset.sourceUrl`, the host reads the
  asset's bytes and their version from one response, and the replace names
  that version (`If-Match`, which the replace now requires). An asset replaced
  meanwhile (412) or deleted (404) is not overwritten: the editor says so and
  offers Save as. Without `sourceUrl` the image is shown from `originalUrl`,
  which names no version, and Save is off.

## 2.0.0-alpha.3 -- 2026-09-03

**A pre-release, carrying no compatibility promise.** Published under the
`alpha` dist-tag.

The image editor: a fabric.js v6 engine behind a framework-agnostic adapter,
with transform tools (crop, rotate, flip, resize), seven filters, insert tools
(shapes, text, mask), a layers panel over the object stack, and a save flow
wired to the Media Library and the VFS.

The adapter is the reason the engine could be replaced without touching the UI
shell or any tool component, and it is why the editor loads as its own lazy
chunk.

### Fixed

- **Save overwrites only a PNG or a JPEG.** Save wrote JPEG bytes over every
  source that was not a PNG: an SVG's vectors became pixels, a GIF lost its
  animation, and the file's name and type no longer said what it held. Save
  now overwrites only a PNG or a JPEG, which the editor writes back in the
  same format; every other format -- GIF, SVG, TIFF, HEIC, BMP, and WebP until
  its export is verified in every supported browser -- has Save as only, and
  the Save button says why. A JPEG whose edit gained transparent areas is not
  written over as PNG under its name: Save says so and opens Save as.
  `writtenBackAs(mimeType)` names the format Save writes a source back as.
- **A photo is saved upright.** Its EXIF orientation is applied when the
  editor opens it, so the saved pixels are turned upright themselves. The
  export carries no EXIF of its own; a JPEG export embeds an sRGB colour
  profile, a PNG export none. The canvas the editor draws on is sRGB: a
  Display P3 photo saved as JPEG loses its own profile, and its colours
  beyond sRGB are clipped (measured, not yet changed). On a JPEG overwrite, a CoolMS backend that
  carries the replaced photo's EXIF into the new file keeps the camera, the
  dates and the location, sets the orientation to normal and removes the stale
  embedded thumbnail. The location is kept: removing it is an action of its
  own, never a side effect of a save.
- The Shapes tool had no icon. Its class named an icon Bootstrap Icons does not
  define, which renders nothing and reports nothing -- measured, it behaved
  identically to a class invented at random.
- The roadmap listed Shapes as planned when it ships, and the feature list
  omitted the insert tools entirely.
- The licence section pointed at `ATTRIBUTION.md`, which the package did not
  copy into the tarball. The file now ships.
- The package described itself as being for "CoolMS DXP", which is not what the
  platform is called, and claimed the package was framework-agnostic when it is
  the engine adapter behind it that is.
