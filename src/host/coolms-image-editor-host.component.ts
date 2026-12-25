import {
    ChangeDetectionStrategy, Component, DestroyRef, HostBinding, HostListener,
    OnInit, ViewChild,
    computed, effect, inject, signal, untracked,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';

import { HttpClient } from '@angular/common/http';
import { Dialog, DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { firstValueFrom } from 'rxjs';

import { CoolmsImageEditorComponent } from '../components/coolms-image-editor.component';
import { OverwriteConfirmDialogComponent } from './overwrite-confirm-dialog.component';
import {
    SaveAsDialogComponent, type CoolmsSaveAsDialogResult,
} from './save-as-dialog.component';
import {
    CoolmsImageEditorHostData, CoolmsImageEditorHostResult,
} from './coolms-image-editor-host.types';
import type { ImageEditorEngine } from '../engine/image-editor-engine.interface';
import { dataUrlOf } from '../engine/data-url';

import {
    CmsSplitButtonComponent,
    ConfirmDialogService,
    EDITOR_HOST,
    HostedSaveRefused,
    type VfsNodeDto,
    EscCoordinatorService,
    type SplitButtonItem,
    ToastService,
    UnsavedChangesService,
    VFS_NODE_WATCH,
} from '@coolms/ui-angular';
import { ImageEditorHttpService } from '../services/image-editor-http.service';

type HostState = 'preparing' | 'editing' | 'saving' | 'error';

/**
 * CDK Dialog host wrapping `CoolmsImageEditorComponent`.
 *
 * Save flow (discriminated context):
 *
 *   Media context:
 *     Save  -> OverwriteConfirm -> POST /api/v1/media/{id}/replace
 *     SaveAs -> SaveAs prompt   -> POST /api/v1/vfs/files/binary (new file under
 *                               the source collection; auto-promoted to an asset)
 *
 *   VFS context:
 *     Save  -> OverwriteConfirm -> POST /api/v1/vfs/files/binary (overwrite=true)
 *     SaveAs -> SaveAs prompt   -> POST /api/v1/vfs/files/binary (overwrite=false)
 *
 *   Cancel -> close with `{ kind: 'cancelled' }` in either context.
 *
 * Save button gating: in the VFS context, `canWrite=false` disables
 * Save (overwriting a read-only file would 403 anyway) but Save as
 * stays enabled -- the user can always save a copy if they have
 * write permission on the parent directory.
 *
 * Failures stay non-fatal: the dialog stays open with state set back
 * to `editing` so the author can retry, and a toast carries a
 * descriptive message (status code -> friendly label, or `.message`
 * fallback). The engine remains live throughout.
 */
/**
 * The format Save writes a source back as, or null when Save may not overwrite it: only PNG and
 * JPEG, which the editor encodes as themselves. GIF (animated or not), SVG, TIFF, HEIC, BMP and WebP -- until its export
 * is verified in every supported browser -- have Save as only: overwriting them would put PNG or JPEG bytes under their
 * name, and an animation or vectors would be lost.
 */
/**
 * What the editor is given: a dialog's data as it is, or, drawn in a host page, the file's node as the page read it, which
 * is read and saved here as File System's dialog does.
 */
export function hostData(given: unknown): CoolmsImageEditorHostData {
    const raw = given as { context?: unknown; node?: VfsNodeDto };
    if (raw?.context === 'vfs' || raw?.context === 'media' || raw?.node === undefined) return given as CoolmsImageEditorHostData;
    const node = raw.node;
    const cut = node.path.replace(/\/+$/, '').lastIndexOf('/');
    return {
        context: 'vfs',
        node: {
            path: node.path,
            id: node.id,
            canWrite: node.permissions?.write ?? false,
            sourceUrl: `/api/v1/vfs/files/preview?path=${encodeURIComponent(node.path)}`,
            filename: node.name,
            mimeType: node.mimeType ?? 'application/octet-stream',
            parentPath: cut <= 0 ? '/' : node.path.slice(0, cut),
        },
    };
}

/** The kinds the editor writes back in their own format, so edits in place: what a host page opens in it. */
export const IMAGE_EDITOR_MIMES: readonly string[] = ['image/png', 'image/jpeg'];

export function writtenBackAs(mimeType: string): 'png' | 'jpeg' | null {
    switch (mimeType.toLowerCase()) {
        case 'image/png':
            return 'png';
        case 'image/jpeg':
        case 'image/jpg':
            return 'jpeg';
        default:
            return null;
    }
}

@Component({
    selector: 'coolms-image-editor-host',
    standalone: true,
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [CoolmsImageEditorComponent, CmsSplitButtonComponent],
    templateUrl: './coolms-image-editor-host.component.html',
    styleUrls: ['./coolms-image-editor-host.component.scss'],
})
export class CoolmsImageEditorHostComponent implements OnInit {
    private readonly cdkDialog   = inject(Dialog);
    private readonly dialogRef   = inject<DialogRef<CoolmsImageEditorHostResult>>(DialogRef, { optional: true });
    /** Present when drawn in a host page: the page's bar names the file and saves it; this draws the image alone. */
    protected readonly host      = inject(EDITOR_HOST, { optional: true });
    private readonly editService = inject(ImageEditorHttpService);
    private readonly toast       = inject(ToastService);
    private readonly http        = inject(HttpClient);
    private readonly esc         = inject(EscCoordinatorService);
    private readonly confirm     = inject(ConfirmDialogService);
    private readonly unsaved     = inject(UnsavedChangesService);
    private readonly destroyRef  = inject(DestroyRef);

    protected readonly data = hostData(inject(DIALOG_DATA));
    /** Read only as the host page's mode says: the tools are put away and the image only shown. */
    protected readonly reading = computed(() => this.host?.readOnly() ?? false);

    /**
     * The file was changed or deleted elsewhere while the editor is open ("the editor says so, from the VFS
     * change event"). Said above the canvas; from then on Save goes to "Save as", never to an overwrite.
     */
    protected readonly changedElsewhere = signal<'changed' | 'deleted' | null>(null);

    readonly state        = signal<HostState>('preparing');
    readonly errorMessage = signal<string | null>(null);

    /**
     * Object URL fed into the embedded shell. Resolved asynchronously in
     * `ngOnInit`: VFS sources go through HttpClient (so the auth interceptor
     * attaches the Bearer token) and become a `blob:` URL the engine can
     * load via a regular `<img>` element. Media sources are public, so the
     * original URL passes through unchanged.
     */
    readonly resolvedSourceUrl = signal<string | null>(null);

    /**
     * Captured the moment the shell finishes loading the image. Save
     * actions check this through the `engineReadyOk` signal so the
     * Save buttons only enable once an engine handle is available.
     */
    private engine: ImageEditorEngine | null = null;

    @ViewChild(CoolmsImageEditorComponent)
    private readonly shell?: CoolmsImageEditorComponent;

    readonly engineReadyOk = signal<boolean>(false);
    readonly isSaving      = computed(() => this.state() === 'saving');
    /**
     * Set once the caller's `requestWrite` resolved true: the server elevated
     * the session, so the flag it computed before no longer describes it.
     */
    private readonly writeGranted = signal<boolean>(false);

    /** Whether the VFS file is writable: the flag, or an elevation granted since. */
    private readonly canWrite = computed(() => {
        const data = this.data;
        return data.context !== 'vfs' || data.node.canWrite || this.writeGranted();
    });

    /**
     * Save (overwrite) is gated on engine readiness AND, for VFS context,
     * write permission -- unless the caller offered `requestWrite`, in which
     * case the button stays live and asks for elevation instead of sitting
     * dead (the control stays live and the server decides).
     */
    readonly canSave       = computed(() => {
        if (!this.engineReadyOk() || this.state() !== 'editing') return false;
        // Only a format the editor writes back as itself is overwritten; any other has Save as only.
        if (!this.savesInItsOwnFormat()) return false;
        // An image whose read named no version is never written over: there is nothing to name as If-Match.
        if (this.readVersion() === null) return false;
        return this.canWrite() || this.canRequestWrite();
    });
    /** The version of the bytes the editor opened: the ETag of the read that delivered them. */
    private readonly readVersion = signal<string | null>(null);
    /** The file the pixels were read from, where the read says it: it is read by its path, and another may stand there by then. */
    private readFile: string | null = null;
    /** The version a VFS overwrite answered with (its contentHash); null until one does. */
    private writtenVersion: string | null = null;

    /**
     * The version of the bytes just saved: the VFS write's own answer, else the ETag of the source read again
     * without its body. None found, Save stays off (only Save as) until the editor is opened again.
     */
    private async versionAfterSave(): Promise<string | null> {
        const written = this.writtenVersion;
        this.writtenVersion = null;
        if (written !== null) return written;
        const source = this.data.context === 'vfs' ? this.data.node.sourceUrl : this.data.asset.sourceUrl;
        if (source === undefined) return null;
        try {
            const response = await firstValueFrom(this.http.head(source, { observe: 'response' }));
            return versionOf(response.headers.get('ETag'));
        } catch {
            return null;
        }
    }
    private readonly canRequestWrite = computed(() => {
        const data = this.data;
        return data.context === 'vfs' && !!data.node.requestWrite;
    });
    /** Save as is gated only on engine readiness -- even read-only sources can be saved as new. */
    readonly canSaveAs     = computed(
        () => this.engineReadyOk() && this.state() === 'editing',
    );
    readonly canClose      = computed(() => this.state() !== 'saving');

    /**
     * Why Save cannot run now, said on the split button (its tooltip and its description, and when pressed); null
     * when it can. Save and close shares it; Save as has its own.
     */
    readonly saveReason = computed((): string | null => {
        if (this.canSave()) return null;
        if (this.state() === 'saving') return 'Saving...';
        if (!this.engineReadyOk() || this.state() !== 'editing') return 'The image is still loading.';
        if (!this.savesInItsOwnFormat()) return this.saveFormatNote();
        if (this.readVersion() === null) {
            return 'This image was opened without its version, so it can only be saved as a new image.';
        }
        return 'You can only read this image. Save it as a new image.';
    });
    /** The further ways to save, in the split button's menu. */
    readonly saveItems = computed((): SplitButtonItem[] => [
        { id: 'save-close', label: 'Save and close', disabledReason: this.saveReason() },
        {
            id: 'save-as',
            label: 'Save as...',
            disabledReason: this.canSaveAs() ? null : (this.state() === 'saving' ? 'Saving...' : 'The image is still loading.'),
        },
    ]);
    /** The last save made while the editor stayed open: handed to the caller when the editor closes. */
    private lastSaved: CoolmsImageEditorHostResult | null = null;
    /** Set by any edit after a save that kept the editor open; the next save leaves of it what it did not take. */
    private readonly editedSinceSave = signal<boolean>(false);
    /** An edit made since the running save took the picture: the file does not have it. */
    private editedWhileSaving = false;
    /** The engine is taking the picture for a save: what it says meanwhile (typing that ends) is in the picture. */
    private isTaking = false;
    /** The overwrite was confirmed once; a later Save in the same session does not ask again. */
    private overwriteConfirmed = false;
    /** A change event heard while a save was running: judged once the save's own version is known. */
    private heardWhileSaving: { readonly kind: string; readonly version?: string | null } | null = null;

    /** Filename header label and default save-as name. */
    readonly filename = computed(
        () => this.data.context === 'media' ? this.data.asset.filename : this.data.node.filename,
    );
    /** Source MIME, drives export format. */
    readonly mimeType = computed(
        () => this.data.context === 'media' ? this.data.asset.mimeType : this.data.node.mimeType,
    );
    /** Whether Save may overwrite the source: the editor writes it back in its own format. */
    readonly savesInItsOwnFormat = computed(() => writtenBackAs(this.mimeType()) !== null);
    /** Why Save is off for this format, said on the button; null when it is not the format. */
    readonly saveFormatNote = computed(() => this.savesInItsOwnFormat()
        ? null
        : 'Save writes an image back only as PNG or JPEG, in its own format. Use Save as for this one.');

    /**
     * CSS-only fullscreen mode, mirroring viewer-modal's pattern.
     * Toggle from the header button or by dblclicking a non-interactive
     * area of the host. ESC exits fullscreen via the EscCoordinator
     * stack so it composes cleanly with any future dialog-level ESC
     * handlers; the host opens with CDK `disableClose: true`, so the
     * dialog itself never closes on ESC -- only the X / Cancel buttons
     * exit the editor.
     */
    readonly isFullscreen = signal(false);

    @HostBinding('class.image-editor-host--fullscreen')
    get fullscreenClass(): boolean {
        return this.isFullscreen();
    }

    @HostBinding('class.image-editor-host--hosted')
    get hostedClass(): boolean {
        return this.host !== null;
    }

    @HostBinding('class.image-editor-host--reading')
    get readingClass(): boolean {
        return this.reading();
    }

    toggleFullscreen(): void {
        this.isFullscreen.update((v) => !v);
    }

    /**
     * Double-click anywhere on the dialog toggles fullscreen, EXCEPT
     * on interactive controls and the editor canvas. The canvas is
     * the primary work surface and fabric.js may bind its own
     * dblclick semantics (object enter, text edit, etc.); excluding
     * it keeps that path clear.
     */
    @HostListener('dblclick', ['$event'])
    protected onDblClick(event: MouseEvent): void {
        // In a host page the page is the editor's whole space.
        if (this.host !== null) return;
        const target = event.target as HTMLElement | null;
        if (target?.closest('button, a, input, select, textarea, canvas')) return;
        this.toggleFullscreen();
    }

    constructor() {
        const watch = inject(VFS_NODE_WATCH, { optional: true });
        const data = this.data;
        if (watch && data.context === 'vfs' && data.node.id) {
            watch({ id: data.node.id, path: data.node.path }).pipe(takeUntilDestroyed()).subscribe(change => {
                // The editor's own write is heard too, perhaps before its answer names the new version: judged
                // after the save, against that version.
                if (this.state() === 'saving') {
                    this.heardWhileSaving = change;
                    return;
                }
                this.judgeChange(change);
            });
        }
        // beforeunload half: a tab close cannot be intercepted by
        // the Cancel button. Disposed with the component so a closed editor
        // stops voting.
        this.destroyRef.onDestroy(this.unsaved.watch(this, () => this.hasEdits()));

        // A page takes the image as saved after every save and turns to reading. Back at editing with something unsaved, it
        // is told so again.
        const host = this.host;
        if (host !== null) {
            effect(() => {
                if (!host.readOnly() && this.editedSinceSave()) untracked(() => host.changed());
            });
        }

        // ESC while fullscreen exits fullscreen. No-op outside
        // fullscreen -- the dialog stays open until Close X / Cancel
        // (per Decision 1: editor had no ESC handler before, and
        // adding a dialog-close shortcut could trigger unsaved-work
        // surprises without a confirm flow in place).
        effect((onCleanup) => {
            if (!this.isFullscreen()) return;
            const unregister = this.esc.register(() => {
                this.isFullscreen.set(false);
                return true;
            });
            onCleanup(unregister);
        });

        // Refit the fabric canvas after every fullscreen toggle. The
        // canvas-mount ResizeObserver also fires on the size change
        // but stays conservative (preserves manual zoom); fullscreen
        // is an intentional viewport switch where re-centering and
        // re-fitting beat any prior manual zoom.
        let firstRun = true;
        effect(() => {
            this.isFullscreen();
            if (firstRun) {
                firstRun = false;
                return;
            }
            // Wait one frame for the CSS class swap (and the
            // ResizeObserver) to land before measuring + refitting.
            setTimeout(() => this.shell?.refit(), 50);
        });
    }

    async ngOnInit(): Promise<void> {
        try {
            // VFS preview is gated by the stateless API firewall, which only
            // accepts a Bearer token on the Authorization header. Plain
            // <img src> requests don't carry one, so Toast UI's
            // loadImageFromURL -> 401 -> "Invalid image loaded.". Fetching
            // through HttpClient runs the auth interceptor, then we hand
            // the engine a same-origin blob: URL it can render normally.
            // Media URLs are public, so we pass them through unchanged.
            // A file's bytes, or a media asset's when the caller says where they are read with their version.
            const versionedSource = this.data.context === 'vfs' ? this.data.node.sourceUrl : this.data.asset.sourceUrl;
            if (versionedSource !== undefined) {
                // The pixels and their version from ONE read: the ETag of exactly these bytes is what an overwrite
                // names, never the listing's version (a separate, earlier read).
                // And never stale pixels in the first place: the read revalidates any copy the browser holds (the
                // server answers 304 or the new bytes). `cache` is honoured by the fetch backend; the XHR backend the
                // admin runs on reads the request's own Cache-Control. If-Match on save stays the backstop.
                const response = await firstValueFrom(
                    this.http.get(versionedSource, {
                        responseType: 'blob',
                        observe: 'response',
                        cache: 'no-cache',
                        headers: { 'Cache-Control': 'max-age=0' },
                    }),
                );
                this.readVersion.set(versionOf(response.headers.get('ETag')));
                this.readFile = response.headers.get('X-CoolMS-File-Id');
                const blob = response.body ?? new Blob();
                this.resolvedSourceUrl.set(await dataUrlOf(blob));
            } else if (this.data.context === 'media') {
                // No versioned read offered: shown from its public URL, and Save stays off (readVersion is null).
                this.resolvedSourceUrl.set(this.data.asset.originalUrl);
            }
            this.state.set('editing');
        } catch (err) {
            this.state.set('error');
            this.errorMessage.set('Failed to load image: ' + this.describeError(err));
            this.host?.refused('This image could not be read, so it cannot be edited here.');
        }
    }

    onEngineReady(engine: ImageEditorEngine): void {
        this.engine = engine;
        this.engineReadyOk.set(true);
        engine.on('historyStateChanged', () => {
            this.editedWhileSaving = true;
            if (this.lastSaved !== null) this.editedSinceSave.set(true);
            // A page counts a change said while a save runs as not saved.
            if (!this.isTaking && this.hasEdits()) this.host?.changed();
        });
        this.tellHost();
    }

    /**
     * Drawn in a host page: once the image is ready, the page is told it can save, or why it cannot, and saves through
     * {@link saveOver}.
     */
    private tellHost(): void {
        const host = this.host;
        if (host === null) return;
        if (!this.savesInItsOwnFormat()) {
            host.refused(this.saveFormatNote() ?? 'This image cannot be saved here.');
            return;
        }
        if (this.readVersion() === null) {
            host.refused('This image was opened without its version, so it is never saved over.');
            return;
        }
        host.register({ save: version => this.saveOver(version), text: () => '' });
    }

    /**
     * The image written over the version the host page names (If-Match), answering the version written. A save the
     * server refuses is thrown with its status, and the page says it; 412 and 404 carry no sentence of their own.
     */
    async saveOver(version: string): Promise<string> {
        const engine = this.engine;
        const data = this.data;
        if (engine === null || data.context !== 'vfs') throw new HostedSaveRefused(0, 'The image is still loading.');
        if (this.contentWantsPng() && writtenBackAs(this.mimeType()) !== 'png') {
            throw new HostedSaveRefused(0, 'This edit has transparent areas, which a JPEG cannot store.');
        }
        this.state.set('saving');
        try {
            this.shell?.deactivateActiveTool();
            const format = this.deriveFormat(this.mimeType(), engine.hasAlpha());
            const blob = await this.taken(engine, format);
            const written = await this.editService.writeVfsFile({
                blob, path: data.node.path, overwrite: true, filename: data.node.filename, ifMatch: version,
            });
            const next = typeof written.contentHash === 'string' && written.contentHash !== '' ? written.contentHash : version;
            this.lastSaved = { kind: 'saved', mode: 'overwrite', vfsPath: data.node.path };
            this.editedSinceSave.set(this.editedWhileSaving);
            this.readVersion.set(next);
            return next;
        } catch (error) {
            if (error instanceof HostedSaveRefused) throw error;
            const status = error !== null && typeof error === 'object' ? (error as { status?: unknown }).status : undefined;
            const code = typeof status === 'number' ? status : 0;
            throw new HostedSaveRefused(code, code === 412 || code === 404 ? null : 'Save failed: ' + this.describeError(error));
        } finally {
            this.state.set('editing');
        }
    }

    /** The split button's menu: Save and close, or Save as. */
    async onSaveMenu(id: string): Promise<void> {
        if (id === 'save-close') await this.onSave(true);
        if (id === 'save-as') await this.onSaveAs();
    }

    onShellError(err: Error): void {
        this.state.set('error');
        this.errorMessage.set(err.message);
    }

    /** Save: overwrite and keep editing at the new version; `close` (Save and close) closes once saved. */
    async onSave(close = false): Promise<void> {
        if (!this.canSave()) return;

        // The flag said read-only and the caller offered a way out: ask.
        // A decline leaves everything as it was, dialog included.
        if (!this.canWrite()) {
            const data = this.data;
            const request = data.context === 'vfs' ? data.node.requestWrite : undefined;
            if (!request || !(await request())) return;
            this.writeGranted.set(true);
        }

        // An edit with transparent areas cannot be written back into a JPEG: overwriting would put PNG bytes under
        // the JPEG's name. Nothing is overwritten; the edit goes to a new PNG through Save as.
        if (this.contentWantsPng() && writtenBackAs(this.mimeType()) !== 'png') {
            this.toast.info('This edit has transparent areas, which a JPEG cannot store. Save it as a new PNG.');
            await this.onSaveAs();
            return;
        }

        // The file moved on (said above the canvas): an overwrite could only be refused, so the edits go to a new image.
        const moved = this.changedElsewhere();
        if (moved !== null) {
            this.toast.info(
                moved === 'changed' ? 'This image was changed since you opened it' : 'This image was deleted since you opened it',
                'Save your edits as a new image',
            );
            await this.onSaveAs();
            return;
        }

        if (!this.overwriteConfirmed) {
            const confirmRef = this.cdkDialog.open<boolean>(OverwriteConfirmDialogComponent, {
                data: { filename: this.filename() },
                backdropClass: 'cdk-overlay-dark-backdrop',
            });
            const confirmed = await firstValueFrom(confirmRef.closed);
            if (confirmed !== true) return;
            this.overwriteConfirmed = true;
        }

        await this.executeSave('overwrite', undefined, close);
    }

    async onSaveAs(): Promise<void> {
        if (!this.canSaveAs()) return;

        // Pre-fill the save-as name with a .png extension (and explain why)
        // when transparency forces PNG over a non-PNG source (C.1d).
        const forcePng =
            this.contentWantsPng() && this.deriveFormat(this.mimeType(), false) !== 'png';

        const dialogRef = this.cdkDialog.open<CoolmsSaveAsDialogResult | undefined>(
            SaveAsDialogComponent,
            {
                data: { sourceFilename: this.filename(), forcePng },
                backdropClass: 'cdk-overlay-dark-backdrop',
            },
        );
        const result = await firstValueFrom(dialogRef.closed);
        if (result === undefined) return;

        await this.executeSave('save_as_new', result.filename);
    }

    /**
     *  `canClose()` only ever meant "not mid-save" -- there was no dirty
     * concept here at all, so a crop, a rotate and three filters were
     * thrown away by Cancel without a word.
     *
     * `engine.canUndo()` is the dirty flag we would otherwise have had to
     * invent: it is true exactly when the user has done something undoable,
     * and it goes back to false if they undo their way to the start.
     */
    onCancel(): void {
        if (!this.canClose()) return;

        const closed: CoolmsImageEditorHostResult = this.lastSaved ?? { kind: 'cancelled' };
        if (!this.hasEdits()) {
            this.dialogRef?.close(closed);

            return;
        }

        this.confirm.confirmDiscard(this.filename()).subscribe((discard) => {
            if (discard) this.dialogRef?.close(closed);
        });
    }

    /**
     * Whether anything is unsaved: before a save the engine's undo depth (it goes back to none when every edit is
     * undone); after a save that kept the editor open, any edit since, undone or not.
     */
    private hasEdits(): boolean {
        if (this.lastSaved !== null) return this.editedSinceSave();
        return this.engine?.canUndo() ?? false;
    }

    /** The picture as it is now, for a save. The engine takes it before it answers: an edit said from here on is not in it. */
    private taken(engine: ImageEditorEngine, format: 'png' | 'jpeg'): Promise<Blob> {
        this.isTaking = true;
        try {
            return engine.export(format, 0.92);
        } finally {
            this.isTaking = false;
            this.editedWhileSaving = false;
        }
    }

    /** A change heard from the VFS: deleted, or a version that is not the one this editor holds. */
    private judgeChange(change: { readonly kind: string; readonly version?: string | null }): void {
        if (change.kind === 'deleted') {
            this.changedElsewhere.set('deleted');
        } else if (change.version == null || change.version !== this.readVersion()) {
            this.changedElsewhere.set('changed');
        }
    }

    private async executeSave(
        mode: 'overwrite' | 'save_as_new',
        filename?: string,
        close = true,
    ): Promise<void> {
        const engine = this.engine;
        if (engine === null) return;

        this.state.set('saving');

        try {
            // Drain any in-flight tool so a mid-edit cropper overlay
            // doesn't get baked into the exported pixels (same safety
            // net as beta.4a).
            this.shell?.deactivateActiveTool();

            const format = this.deriveFormat(this.mimeType(), engine.hasAlpha());
            const blob   = await this.taken(engine, format);

            const result = this.data.context === 'media'
                ? await this.saveMedia(this.data, mode, blob, filename, format)
                : await this.saveVfs(this.data, mode, blob, filename, format);

            this.toast.success(mode === 'overwrite' ? 'Image saved' : 'New image created');
            if (mode === 'save_as_new' || close) {
                this.dialogRef?.close(result);
                return;
            }
            // Saved and still open: the next Save names the version just written.
            this.lastSaved = result;
            this.editedSinceSave.set(this.editedWhileSaving);
            this.readVersion.set(await this.versionAfterSave());
            this.state.set('editing');
            const heard = this.heardWhileSaving;
            this.heardWhileSaving = null;
            if (heard !== null) this.judgeChange(heard);
        } catch (error) {
            this.heardWhileSaving = null;
            this.state.set('editing');
            const status = error !== null && typeof error === 'object' ? (error as { status?: unknown }).status : undefined;
            if (mode === 'overwrite' && (status === 412 || status === 404)) {
                // The file moved on since it was opened: the edits go to a new image, never over it.
                this.toast.info(
                    status === 412 ? 'This image was changed since you opened it' : 'This image was deleted since you opened it',
                    'Save your edits as a new image',
                );
                await this.onSaveAs();
                return;
            }
            this.toast.error('Save failed: ' + this.describeError(error));
            console.error('CoolmsImageEditorHost save failed:', error);
        }
    }

    private async saveMedia(
        data: Extract<CoolmsImageEditorHostData, { context: 'media' }>,
        mode: 'overwrite' | 'save_as_new',
        blob: Blob,
        newFilename: string | undefined,
        format: 'png' | 'jpeg',
    ): Promise<CoolmsImageEditorHostResult> {
        if (mode === 'overwrite') {
            // A transparency-forced PNG of a JPEG source changes the
            // bytes' format; the replace endpoint allows same-major-type
            // (image/jpeg -> image/png) and re-derives the MIME from the
            // content, so a matching .png name keeps the asset coherent.
            const response = await this.editService.replaceMediaAsset({
                blob,
                assetUuid: data.asset.uuid,
                filename:  this.ensureExtension(data.asset.filename, format),
                // canSave admits an overwrite only with a version read.
                ifMatch:   this.readVersion() ?? '',
            });
            return {
                kind:      'saved',
                mode:      'overwrite',
                assetUuid: typeof response.id === 'string' && response.id !== '' ? response.id : data.asset.uuid,
            };
        }

        // "Save as" writes a fresh file via the live VFS binary endpoint.
        // The old `POST /api/v1/media/upload` route was removed (#87), so a
        // new image is created the current way: write it under the source
        // collection's `/media/{collection}/` directory and let the VFS-change
        // listeners auto-promote it to a managed media asset with thumbnails
        //. It then appears in the grid via the realtime refresh.
        const finalName = this.ensureExtension(newFilename ?? this.deriveSaveAsName(data.asset.filename), format);
        const targetDir = this.parentDir(data.asset.path ?? null) ?? '/media/uploads';
        const newPath   = this.joinPath(targetDir, finalName);
        const response  = await this.editService.writeVfsFile({
            blob,
            path:      newPath,
            overwrite: false,
            filename:  finalName,
            copyOf:    this.readFile || data.asset.uuid,
        });
        return {
            kind:      'saved',
            mode:      'save_as_new',
            assetUuid: typeof response.id === 'string' && response.id !== '' ? response.id : undefined,
        };
    }

    private async saveVfs(
        data: Extract<CoolmsImageEditorHostData, { context: 'vfs' }>,
        mode: 'overwrite' | 'save_as_new',
        blob: Blob,
        newFilename: string | undefined,
        format: 'png' | 'jpeg',
    ): Promise<CoolmsImageEditorHostResult> {
        if (mode === 'overwrite') {
            // Overwrite is pinned to the existing path, so the extension
            // can't change here; the bytes carry the (possibly PNG)
            // format and the VFS write re-derives the MIME from content.
            const written = await this.editService.writeVfsFile({
                blob,
                path:      data.node.path,
                overwrite: true,
                filename:  data.node.filename,
                ifMatch:   this.readVersion(),
            });
            this.writtenVersion = typeof written.contentHash === 'string' && written.contentHash !== ''
                ? written.contentHash
                : null;
            return { kind: 'saved', mode: 'overwrite', vfsPath: data.node.path };
        }

        const finalName = this.ensureExtension(newFilename ?? this.deriveSaveAsName(data.node.filename), format);
        const newPath   = this.joinPath(data.node.parentPath, finalName);
        await this.editService.writeVfsFile({
            blob,
            path:      newPath,
            overwrite: false,
            filename:  finalName,
            copyOf:    this.readFile || data.node.id,
        });
        return { kind: 'saved', mode: 'save_as_new', vfsPath: newPath };
    }

    /**
     * Pull a user-readable message out of whatever the HTTP layer
     * threw at us. Angular's `HttpErrorResponse` implements the
     * `Error` interface but doesn't extend the class, so a plain
     * `instanceof Error` check misses it and we'd fall through to
     * "unknown error".
     */
    private describeError(error: unknown): string {
        if (error !== null && typeof error === 'object') {
            const status = (error as { status?: unknown }).status;
            if (typeof status === 'number') {
                if (status === 403) return 'permission denied (403)';
                if (status === 404) return 'asset not found (404)';
                if (status === 409) return 'a file already exists at that name (409)';
                if (status === 0)   return 'network error';
                return `HTTP ${status}`;
            }
            const message = (error as { message?: unknown }).message;
            if (typeof message === 'string' && message !== '') return message;
        }
        if (error instanceof Error && error.message !== '') return error.message;
        return 'unknown error';
    }

    /**
     * Export format. Content wins over source: when the flattened image
     * has any transparency (a mask / clipPath cut-out, or a transparent
     * source) we force PNG, because flattening it onto an opaque JPEG
     * loses the cut-away region to opaque black (the C.1d fix -- masked
     * Save-as previously baked black corners). Otherwise it follows the
     * source MIME (PNG stays PNG, everything else -> JPEG, the two formats
     * the underlying canvas reliably encodes).
     */
    private deriveFormat(mimeType: string, hasAlpha: boolean): 'png' | 'jpeg' {
        if (hasAlpha) return 'png';
        return mimeType === 'image/png' ? 'png' : 'jpeg';
    }

    /** Whether the current edit has transparency the export must preserve. */
    private contentWantsPng(): boolean {
        return this.engine?.hasAlpha() ?? false;
    }

    /**
     * Normalise a filename's extension to match the export format, so a
     * forced-PNG save (transparency preserved) doesn't keep a `.jpg`
     * name. `jpg`/`jpeg` both satisfy the JPEG format.
     */
    private ensureExtension(name: string, format: 'png' | 'jpeg'): string {
        const dot = name.lastIndexOf('.');
        const cur = dot > 0 ? name.slice(dot).toLowerCase() : '';
        if (format === 'png'  && cur === '.png') return name;
        if (format === 'jpeg' && (cur === '.jpg' || cur === '.jpeg')) return name;
        const stem = dot > 0 ? name.slice(0, dot) : name;
        return stem + (format === 'png' ? '.png' : '.jpg');
    }

    private deriveSaveAsName(source: string): string {
        const dotIdx = source.lastIndexOf('.');
        if (dotIdx <= 0) return source + '-edited';
        return source.slice(0, dotIdx) + '-edited' + source.slice(dotIdx);
    }

    private parentDir(path: string | null): string | null {
        if (path === null || path === '') return null;
        const trimmed = path.replace(/\/+$/, '');
        const idx = trimmed.lastIndexOf('/');
        if (idx <= 0) return '/';
        return trimmed.slice(0, idx);
    }

    private joinPath(parent: string, name: string): string {
        const left  = parent.replace(/\/+$/, '');
        const right = name.replace(/^\/+/, '');
        return `${left}/${right}`;
    }
}

/** The version an ETag names: `"abc"` and `W/"abc"` are both `abc`; no ETag, no version. */
export function versionOf(etag: string | null): string | null {
    const value = (etag ?? '').trim().replace(/^W\//, '').replace(/^"(.*)"$/, '$1');
    return value === '' ? null : value;
}
