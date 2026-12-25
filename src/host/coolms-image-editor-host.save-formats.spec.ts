import { vi } from 'vitest';
import type { Mock } from 'vitest';
import { Component, inject } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Dialog, DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { of } from 'rxjs';
import { userEvent } from 'vitest/browser';
import {
    ConfirmDialogService,
    EscCoordinatorService,
    ToastService,
    UnsavedChangesService,
} from '@coolms/ui-angular';
import { CoolmsImageEditorHostComponent, writtenBackAs } from './coolms-image-editor-host.component';
import { CoolmsImageEditorHostData } from './coolms-image-editor-host.types';
import { SaveAsDialogComponent, type CoolmsSaveAsDialogResult } from './save-as-dialog.component';
import { ImageEditorHttpService } from '../services/image-editor-http.service';
import type { ImageEditorEngine } from '../engine/image-editor-engine.interface';

/**
 * Save overwrites only a PNG or a JPEG, which the editor writes back in the same format. Every
 * other format has Save as only: overwriting it would put PNG or JPEG bytes under its name -- an SVG's vectors become
 * pixels, a GIF loses its animation, and the file's name and type no longer say what it holds.
 */
describe('CoolmsImageEditorHost -- Save writes back only the formats it writes as themselves', () => {
    const SOURCE = '/api/v1/vfs/files/preview?path=%2Fhome%2Fp%2Fpicture';
    let writes: Mock;
    let opened: Mock;
    let info: Mock;

    function aHost(mimeType: string, filename: string): CoolmsImageEditorHostComponent {
        writes = vi.fn().mockResolvedValue({});
        // The overwrite confirmation answers yes; Save as is cancelled (nothing to name).
        opened = vi.fn().mockImplementation((component: unknown) =>
            ({ closed: of(component === SaveAsDialogComponent ? undefined : true) }));
        info = vi.fn();
        const data = {
            context: 'vfs',
            node: {
                path: '/home/p/' + filename, id: 'n1', canWrite: true, sourceUrl: SOURCE, filename, mimeType,
                parentPath: '/home/p', dimensions: null,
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

    /** Opens the editor on bytes read at version "v1"; its edit has transparency or not. */
    async function open(host: CoolmsImageEditorHostComponent, transparent = false): Promise<void> {
        const opening = host.ngOnInit();
        TestBed.inject(HttpTestingController).expectOne(SOURCE).flush(new Blob(['bytes']), { headers: { ETag: '"v1"' } });
        await opening;
        host.onEngineReady({ export: async () => new Blob(['edited']), hasAlpha: () => transparent, on: () => undefined } as unknown as ImageEditorEngine);
    }

    for (const [mime, name] of [['image/png', 'picture.png'], ['image/jpeg', 'picture.jpg']] as const) {
        it(`a ${mime} is overwritten by Save, in its own format`, async () => {
            const host = aHost(mime, name);
            await open(host);

            expect(host.canSave()).toBe(true);
            await host.onSave(true);

            expect(writes).toHaveBeenCalledTimes(1);
            expect(writes.mock.lastCall![0]).toEqual(expect.objectContaining({ overwrite: true, ifMatch: 'v1' }));
        });
    }

    const saveAsOnly: ReadonlyArray<readonly [string, string]> = [
        ['image/gif', 'loop.gif'],
        ['image/svg+xml', 'logo.svg'],
        ['image/webp', 'photo.webp'],
        ['image/tiff', 'scan.tiff'],
        ['image/heic', 'phone.heic'],
        ['image/bmp', 'old.bmp'],
    ];
    for (const [mime, name] of saveAsOnly) {
        it(`a ${mime} has Save as only: Save is off, says why, and writes nothing over it`, async () => {
            const host = aHost(mime, name);
            await open(host);

            expect(host.canSave()).toBe(false);
            expect(host.saveFormatNote()).toContain('Save as');
            await host.onSave(true);

            expect(writes).not.toHaveBeenCalled();
            expect(host.canSaveAs(), 'the edits can go to a new image').toBe(true);
        });
    }

    it('a JPEG whose edit gained transparency is not overwritten: Save says so and opens Save as', async () => {
        const host = aHost('image/jpeg', 'picture.jpg');
        await open(host, true);

        await host.onSave(true);

        expect(writes).not.toHaveBeenCalled();
        expect(info).toHaveBeenCalledTimes(1);
        expect(opened).toHaveBeenCalledWith(SaveAsDialogComponent, expect.anything());
    });

    it('names the format Save writes back as, by MIME type', () => {
        expect(writtenBackAs('image/png')).toBe('png');
        expect(writtenBackAs('image/jpeg')).toBe('jpeg');
        expect(writtenBackAs('image/jpg')).toBe('jpeg');
        expect(writtenBackAs('IMAGE/PNG')).toBe('png');
        expect(writtenBackAs('image/webp')).toBeNull();
        expect(writtenBackAs('image/gif')).toBeNull();
    });
});

@Component({ standalone: true, template: '<button type="button" id="save-as" (click)="open()">Save as</button>' })
class OwnerComponent {
    private readonly dialog = inject(Dialog);
    readonly names: (string | undefined)[] = [];
    opened = 0;

    open(): void {
        this.opened++;
        this.dialog.open<CoolmsSaveAsDialogResult | undefined>(SaveAsDialogComponent, { data: { sourceFilename: 'picture.png', forcePng: false } })
            .closed.subscribe(result => this.names.push(result?.filename));
    }
}

/** The window closes as the key goes down; the rest of the press must not reach the button that gets the focus back. */
describe('the Save as window, closed with Enter', () => {
    it('gives the name once and is not opened again', async () => {
        const fixture = TestBed.createComponent(OwnerComponent);
        document.body.appendChild(fixture.nativeElement as HTMLElement);
        const settle = async (): Promise<void> => {
            for (let i = 0; i < 6; i++) {
                await new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));
                fixture.detectChanges();
            }
        };
        try {
            await settle();
            await userEvent.click((fixture.nativeElement as HTMLElement).querySelector('#save-as')!);
            await settle();
            await userEvent.click(document.querySelector('.save-as-dialog input')!);
            await userEvent.keyboard('{Enter}');
            await settle();

            expect(fixture.componentInstance.names).toEqual(['picture-edited.png']);
            expect(fixture.componentInstance.opened).toBe(1);
            expect(document.querySelectorAll('.save-as-dialog').length).toBe(0);
        } finally {
            TestBed.inject(Dialog).closeAll();
            fixture.destroy();
            (fixture.nativeElement as HTMLElement).remove();
        }
    }, 20000);
});
