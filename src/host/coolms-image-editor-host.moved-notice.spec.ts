import { vi } from 'vitest';
import type { Mock } from 'vitest';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting, type TestRequest } from '@angular/common/http/testing';
import { Dialog, DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { of } from 'rxjs';
import {
    ConfirmDialogService,
    EscCoordinatorService,
    ToastService,
    UnsavedChangesService,
} from '@coolms/ui-angular';
import { CoolmsImageEditorHostComponent } from './coolms-image-editor-host.component';
import { CoolmsImageEditorHostData } from './coolms-image-editor-host.types';
import { SaveAsDialogComponent } from './save-as-dialog.component';
import { OverwriteConfirmDialogComponent } from './overwrite-confirm-dialog.component';
import { ImageEditorHttpService } from '../services/image-editor-http.service';
import type { ImageEditorEngine } from '../engine/image-editor-engine.interface';

/**
 * Once the editor has said the image was changed or deleted elsewhere, Save never offers the overwrite the server would
 * refuse: it goes to Save as, saying why, as the code editor does.
 */
describe('CoolmsImageEditorHost -- after a changed or deleted notice, Save goes to Save as', () => {
    const SOURCE = '/api/v1/vfs/files/preview?path=%2Fhome%2Fp%2Fpicture.png';
    let writes: Mock;
    let opened: Mock;
    let info: Mock;

    function aHost(): CoolmsImageEditorHostComponent {
        writes = vi.fn().mockResolvedValue({});
        // Save as is cancelled (nothing named); the overwrite confirmation would answer yes.
        opened = vi.fn().mockImplementation((component: unknown) =>
            ({ closed: of(component === SaveAsDialogComponent ? undefined : true) }));
        info = vi.fn();
        const data = {
            context: 'vfs',
            node: {
                path: '/home/p/picture.png', id: 'n1', canWrite: true, sourceUrl: SOURCE, filename: 'picture.png',
                mimeType: 'image/png', parentPath: '/home/p', dimensions: null,
            },
        } as unknown as CoolmsImageEditorHostData;
        TestBed.configureTestingModule({
            imports: [CoolmsImageEditorHostComponent],
            providers: [
                provideHttpClient(),
                provideHttpClientTesting(),
                { provide: DIALOG_DATA, useValue: data },
                { provide: DialogRef, useValue: { close: () => undefined } },
                { provide: Dialog, useValue: { open: opened } },
                { provide: ImageEditorHttpService, useValue: { writeVfsFile: writes, replaceMediaAsset: writes } },
                { provide: ToastService, useValue: { success: () => undefined, error: () => undefined, info } },
                { provide: ConfirmDialogService, useValue: { open: () => of(true) } },
                { provide: EscCoordinatorService, useValue: { register: () => () => undefined } },
                { provide: UnsavedChangesService, useValue: { watch: () => () => undefined } },
            ],
        });
        TestBed.overrideComponent(CoolmsImageEditorHostComponent, { set: { template: '', styleUrls: [], imports: [] } });
        return TestBed.createComponent(CoolmsImageEditorHostComponent).componentInstance;
    }

    async function open(host: CoolmsImageEditorHostComponent): Promise<void> {
        const opening = host.ngOnInit();
        TestBed.inject(HttpTestingController).expectOne(SOURCE).flush(new Blob(['bytes']), { headers: { ETag: '"v1"' } });
        await opening;
        host.onEngineReady({ export: async () => new Blob(['edited']), hasAlpha: () => false, on: () => undefined } as unknown as ImageEditorEngine);
    }

    const noticed = (host: CoolmsImageEditorHostComponent) =>
        (host as unknown as { changedElsewhere: ReturnType<typeof signal<'changed' | 'deleted' | null>> }).changedElsewhere;

    for (const notice of ['changed', 'deleted'] as const) {
        it(`a ${notice} notice: Save opens Save as, says why, and sends no overwrite`, async () => {
            const host = aHost();
            await open(host);
            noticed(host).set(notice);

            await host.onSave(true);

            expect(writes).not.toHaveBeenCalled();
            const components = opened.mock.calls.map(a => a[0]);
            expect(components).toContain(SaveAsDialogComponent);
            expect(components).not.toContain(OverwriteConfirmDialogComponent);
            expect(info).toHaveBeenCalledWith(
                notice === 'changed' ? 'This image was changed since you opened it' : 'This image was deleted since you opened it',
                'Save your edits as a new image',
            );
        });
    }

    it('without a notice, Save asks to overwrite as before', async () => {
        const host = aHost();
        await open(host);
        await host.onSave(true);
        expect(opened.mock.calls.map(a => a[0])).toContain(OverwriteConfirmDialogComponent);
        expect(writes).toHaveBeenCalledTimes(1);
    });
});

/** A new image made with "Save as" names the file it was made from, in the media library and among files alike. */
describe('CoolmsImageEditorHost -- Save as names the file the new image is made from', () => {
    const WRITE = '/api/v1/vfs/files/binary';
    const SOURCE = '/api/v1/vfs/files/preview?path=%2Fhome%2Fp%2Fpicture.png';
    const FILE: CoolmsImageEditorHostData = {
        context: 'vfs',
        node: {
            path: '/home/p/picture.png', id: 'n1', canWrite: true, sourceUrl: SOURCE, filename: 'picture.png',
            mimeType: 'image/png', parentPath: '/home/p', dimensions: null,
        },
    };
    const ASSET: CoolmsImageEditorHostData = {
        context: 'media',
        asset: {
            uuid: 'a1', originalUrl: '/media/library/photo.png', sourceUrl: SOURCE, filename: 'photo.png',
            mimeType: 'image/png', path: '/media/library/photo.png', dimensions: null,
        },
    };
    let http: HttpTestingController;
    let close: Mock;

    async function open(data: CoolmsImageEditorHostData, says: Record<string, string> = {}): Promise<CoolmsImageEditorHostComponent> {
        close = vi.fn();
        // Save as is given a name; the overwrite confirmation answers yes.
        const opened = (component: unknown) =>
            ({ closed: of(component === SaveAsDialogComponent ? { filename: 'new.png' } : true) });
        TestBed.configureTestingModule({
            imports: [CoolmsImageEditorHostComponent],
            providers: [
                provideHttpClient(),
                provideHttpClientTesting(),
                { provide: DIALOG_DATA, useValue: data },
                { provide: DialogRef, useValue: { close } },
                { provide: Dialog, useValue: { open: opened } },
                { provide: ToastService, useValue: { success: () => undefined, error: () => undefined, info: () => undefined } },
                { provide: ConfirmDialogService, useValue: { open: () => of(true) } },
                { provide: EscCoordinatorService, useValue: { register: () => () => undefined } },
                { provide: UnsavedChangesService, useValue: { watch: () => () => undefined } },
            ],
        });
        TestBed.overrideComponent(CoolmsImageEditorHostComponent, { set: { template: '', styleUrls: [], imports: [] } });
        const host = TestBed.createComponent(CoolmsImageEditorHostComponent).componentInstance;
        http = TestBed.inject(HttpTestingController);
        const opening = host.ngOnInit();
        http.expectOne(SOURCE).flush(new Blob(['bytes']), { headers: { ETag: '"v1"', ...says } });
        await opening;
        host.onEngineReady({
            export: async () => new Blob(['edited']), hasAlpha: () => false, on: () => undefined,
        } as unknown as ImageEditorEngine);
        return host;
    }

    /** The write a save sends, once the picture has been taken. */
    const theWrite = (): Promise<TestRequest> => vi.waitFor(() => http.expectOne(WRITE));
    const field = (sent: TestRequest, name: string): FormDataEntryValue | null => (sent.request.body as FormData).get(name);

    for (const [what, data, id, path] of [
        ['a file', FILE, 'n1', '/home/p/new.png'],
        ['an image of the media library', ASSET, 'a1', '/media/library/new.png'],
    ] as const) {
        it(`of ${what}, the one that was read where another has come to its place`, async () => {
            const host = await open(data, { 'X-CoolMS-File-Id': 'n7' });
            const saving = host.onSaveAs();
            const sent = await theWrite();

            expect(field(sent, 'copyOf')).toBe('n7');

            sent.flush({ id: 'made' });
            await saving;
        });

        it(`of ${what}`, async () => {
            const host = await open(data);
            const saving = host.onSaveAs();
            const sent = await theWrite();

            expect(field(sent, 'copyOf')).toBe(id);
            expect(field(sent, 'path')).toBe(path);
            expect(field(sent, 'overwrite')).toBe('0');

            sent.flush({ id: 'made' });
            await saving;
            expect(close).toHaveBeenCalledWith(expect.objectContaining({ kind: 'saved', mode: 'save_as_new' }));
            http.verify();
        });
    }

    it('also where Save was refused because the file was deleted meanwhile', async () => {
        const host = await open(FILE);
        const saving = host.onSave(true);
        const refused = await theWrite();
        expect(field(refused, 'overwrite')).toBe('1');
        expect((refused.request.body as FormData).has('copyOf'), 'a save over the file makes no new one').toBe(false);

        refused.flush({ title: 'Not Found', status: 404 }, { status: 404, statusText: 'Not Found' });
        const sent = await theWrite();
        expect([field(sent, 'copyOf'), field(sent, 'path'), field(sent, 'overwrite')]).toEqual(['n1', '/home/p/new.png', '0']);

        sent.flush({ id: 'made' });
        await saving;
        http.verify();
    });

    it('names nothing for a file whose caller gave no id', async () => {
        const host = await open({ ...FILE, node: { ...FILE.node, id: undefined } });
        const saving = host.onSaveAs();
        const sent = await theWrite();
        expect((sent.request.body as FormData).has('copyOf')).toBe(false);
        sent.flush({});
        await saving;
    });
});
