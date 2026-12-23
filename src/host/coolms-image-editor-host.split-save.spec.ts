import { vi } from 'vitest';
import type { Mock } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Dialog, DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { of, Subject } from 'rxjs';
import {
    ConfirmDialogService,
    EscCoordinatorService,
    ToastService,
    UnsavedChangesService,
    VFS_NODE_WATCH,
} from '@coolms/ui-angular';
import { CoolmsImageEditorHostComponent } from './coolms-image-editor-host.component';
import { CoolmsImageEditorHostData } from './coolms-image-editor-host.types';
import { OverwriteConfirmDialogComponent } from './overwrite-confirm-dialog.component';
import { ImageEditorHttpService } from '../services/image-editor-http.service';
import type { ImageEditorEngine } from '../engine/image-editor-engine.interface';

interface Change { readonly kind: string; readonly version?: string | null }

/**
 * Save is a split button: Save overwrites and keeps the editor open at the version it wrote; Save and close and Save
 * as are in its menu. A refused Save says why. The editor's own write, heard while it saves, is never taken for a
 * change made elsewhere; a save made while it stayed open is handed to the caller when it closes.
 */
describe('CoolmsImageEditorHost -- the split Save', () => {
    const SOURCE = '/api/v1/vfs/files/preview?path=%2Fhome%2Fp%2Fpicture.png';
    let writes: Mock;
    let opened: Mock;
    let closed: Mock;
    let discard: boolean;
    let changes: Subject<Change>;
    let history: (() => void) | null;
    let undoable: boolean;

    function aHost(over: Partial<{ canWrite: boolean; context: 'vfs' | 'media' }> = {}): CoolmsImageEditorHostComponent {
        writes = vi.fn().mockImplementation(async () => {
            // The write is heard on the change feed before its answer comes back.
            changes.next({ kind: 'changed', version: 'v2' });
            return { contentHash: 'v2' };
        });
        opened = vi.fn().mockImplementation(() => ({ closed: of(true) }));
        closed = vi.fn();
        discard = true;
        changes = new Subject<Change>();
        history = null;
        undoable = true;
        const data = (over.context ?? 'vfs') === 'vfs'
            ? {
                context: 'vfs',
                node: {
                    path: '/home/p/picture.png', id: 'n1', canWrite: over.canWrite ?? true, sourceUrl: SOURCE,
                    filename: 'picture.png', mimeType: 'image/png', parentPath: '/home/p', dimensions: null,
                },
            }
            : {
                context: 'media',
                asset: {
                    uuid: 'a1', filename: 'picture.png', mimeType: 'image/png', sourceUrl: SOURCE,
                    path: '/media/c/picture.png', dimensions: null,
                },
            };
        TestBed.configureTestingModule({
            imports: [CoolmsImageEditorHostComponent],
            providers: [
                provideHttpClient(),
                provideHttpClientTesting(),
                { provide: DIALOG_DATA, useValue: data as unknown as CoolmsImageEditorHostData },
                { provide: DialogRef, useValue: { close: closed } },
                { provide: Dialog, useValue: { open: opened } },
                { provide: ImageEditorHttpService, useValue: { writeVfsFile: writes, replaceMediaAsset: vi.fn().mockResolvedValue({ id: 'a1' }) } },
                { provide: ToastService, useValue: { success: () => undefined, error: () => undefined, info: () => undefined } },
                { provide: ConfirmDialogService, useValue: { confirmDiscard: () => of(discard) } },
                { provide: EscCoordinatorService, useValue: { register: () => () => undefined } },
                { provide: UnsavedChangesService, useValue: { watch: () => () => undefined } },
                { provide: VFS_NODE_WATCH, useValue: () => changes.asObservable() },
            ],
        });
        TestBed.overrideComponent(CoolmsImageEditorHostComponent, { set: { template: '', styleUrls: [], imports: [] } });
        return TestBed.createComponent(CoolmsImageEditorHostComponent).componentInstance;
    }

    /** `taking` runs while the engine takes the picture for a save. */
    async function open(host: CoolmsImageEditorHostComponent, taking: () => void = () => undefined): Promise<void> {
        const opening = host.ngOnInit();
        TestBed.inject(HttpTestingController).expectOne(SOURCE).flush(new Blob(['bytes']), { headers: { ETag: '"v1"' } });
        await opening;
        host.onEngineReady({
            export: async () => { taking(); return new Blob(['edited']); },
            hasAlpha: () => false,
            canUndo: () => undoable,
            on: (event: string, handler: () => void) => { if (event === 'historyStateChanged') history = handler; },
        } as unknown as ImageEditorEngine);
    }

    it('Save keeps the editor open; the next Save names the version written and does not ask again', async () => {
        const host = aHost();
        await open(host);

        await host.onSave();
        expect(closed).not.toHaveBeenCalled();
        expect(host.state()).toBe('editing');
        expect(writes.mock.lastCall![0]).toEqual(expect.objectContaining({ overwrite: true, ifMatch: 'v1' }));

        await host.onSave();
        expect(writes).toHaveBeenCalledTimes(2);
        expect(writes.mock.lastCall![0]).toEqual(expect.objectContaining({ ifMatch: 'v2' }));
        const confirmations = opened.mock.calls.filter(([c]) => c === OverwriteConfirmDialogComponent);
        expect(confirmations).toHaveLength(1);
    });

    it('the editor\'s own write heard during the save is not a change made elsewhere; another version is', async () => {
        const host = aHost();
        await open(host);

        await host.onSave();
        expect((host as unknown as { changedElsewhere: () => unknown }).changedElsewhere()).toBeNull();

        changes.next({ kind: 'changed', version: 'v9' });
        expect((host as unknown as { changedElsewhere: () => unknown }).changedElsewhere()).toBe('changed');
    });

    it('Save and close closes with the save; Cancel after a Save hands that save back', async () => {
        const host = aHost();
        await open(host);
        await host.onSaveMenu('save-close');
        expect(closed).toHaveBeenCalledWith({ kind: 'saved', mode: 'overwrite', vfsPath: '/home/p/picture.png' });

        TestBed.resetTestingModule();
        const again = aHost();
        await open(again);
        await again.onSave();
        again.onCancel();
        expect(closed).toHaveBeenCalledWith({ kind: 'saved', mode: 'overwrite', vfsPath: '/home/p/picture.png' });
    });

    it('after a Save, only an edit since makes Cancel ask; the undo stack alone does not', async () => {
        const host = aHost();
        await open(host);
        await host.onSave();

        const asked = vi.spyOn(TestBed.inject(ConfirmDialogService), 'confirmDiscard');
        host.onCancel();
        expect(asked).not.toHaveBeenCalled();

        TestBed.resetTestingModule();
        const edited = aHost();
        await open(edited);
        await edited.onSave();
        history!();
        discard = false;
        const askedAgain = vi.spyOn(TestBed.inject(ConfirmDialogService), 'confirmDiscard');
        edited.onCancel();
        expect(askedAgain).toHaveBeenCalled();
        expect(closed).not.toHaveBeenCalled();
    });

    it('an edit made while a save is on its way is not in it: Cancel asks', async () => {
        const host = aHost();
        await open(host);
        writes.mockImplementationOnce(async () => {
            history!();
            return { contentHash: 'v2' };
        });
        await host.onSave();
        discard = false;
        const asked = vi.spyOn(TestBed.inject(ConfirmDialogService), 'confirmDiscard');
        host.onCancel();
        expect(asked).toHaveBeenCalled();
        expect(closed).not.toHaveBeenCalled();

        // The next save takes it.
        await host.onSave();
        host.onCancel();
        expect(closed).toHaveBeenCalledTimes(1);
    });

    it('what the engine says while it takes the picture is in it: Cancel asks nothing', async () => {
        const host = aHost();
        await open(host, () => history!());
        await host.onSave();
        await host.onSave();
        const asked = vi.spyOn(TestBed.inject(ConfirmDialogService), 'confirmDiscard');
        host.onCancel();
        expect(asked).not.toHaveBeenCalled();
        expect(closed).toHaveBeenCalledTimes(1);
    });

    it('a refused Save says why, and Save and close says the same in the menu', async () => {
        const host = aHost({ canWrite: false });
        await open(host);

        expect(host.canSave()).toBe(false);
        expect(host.saveReason()).toBe('You can only read this image. Save it as a new image.');
        expect(host.saveItems()).toEqual([
            { id: 'save-close', label: 'Save and close', disabledReason: 'You can only read this image. Save it as a new image.' },
            { id: 'save-as', label: 'Save as...', disabledReason: null },
        ]);
    });

    it('a media asset: after a Save that keeps it open, the version is read again without the body', async () => {
        const host = aHost({ context: 'media' });
        await open(host);

        const saving = host.onSave();
        await Promise.resolve();
        await new Promise((r) => setTimeout(r, 0));
        const head = TestBed.inject(HttpTestingController).expectOne((r) => r.method === 'HEAD' && r.url === SOURCE);
        head.flush(null, { headers: { ETag: '"m2"' } });
        await saving;

        expect(host.canSave()).toBe(true);
        expect(closed).not.toHaveBeenCalled();
    });
});
