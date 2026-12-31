import { vi } from 'vitest';
import type { Mock } from 'vitest';
import { Component, input, output, reflectComponentType, signal, type Type, type WritableSignal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Dialog, DIALOG_DATA } from '@angular/cdk/dialog';
import { of } from 'rxjs';
import {
    ConfirmDialogService,
    EDITOR_HOST,
    EscCoordinatorService,
    HostedSaveRefused,
    ToastService,
    UnsavedChangesService,
    type HostedEditor,
} from '@coolms/ui-angular';
import { CmsEditorStatusbarComponent } from '@coolms/core-angular';
import { CoolmsImageEditorComponent } from '../components/coolms-image-editor.component';
import { EditorTabsComponent } from '../components/editor-tabs/editor-tabs.component';
import { SidePanelComponent } from '../components/side-panel/side-panel.component';
import { CoolmsImageEditorHostComponent, hostData } from './coolms-image-editor-host.component';
import { ImageEditorHttpService } from '../services/image-editor-http.service';
import type { ImageEditorEngine } from '../engine/image-editor-engine.interface';
import { dataUrlOf } from '../engine/data-url';

/** The editor's place taken by one tool, so the page around it is what is tested. */
@Component({ selector: 'coolms-image-editor', template: '<button type="button">Rotate</button>' })
class OneToolComponent {
    readonly sourceUrl = input<string>();
    readonly sourceFilename = input<string>();
    readonly engineReady = output<ImageEditorEngine>();
    readonly failed = output<Error>();
}

/**
 * Drawn in a host page, the image editor is given the file's node as the page read it, draws no bar of its own, tells
 * the page once the image is ready that it can save (or why it cannot), tells it when the image is edited, and saves
 * over the version the page names, answering the version written.
 */
describe('CoolmsImageEditorHost -- drawn in a host page', () => {
    const SOURCE = '/api/v1/vfs/files/preview?path=%2Fhome%2Fp%2Fphoto%20one.png';
    let writes: Mock;
    let opened: Mock;
    let host: { readOnly: WritableSignal<boolean>; changed: Mock; refused: Mock; register: Mock };
    let history: (() => void) | null;

    const node = (mimeType = 'image/png') => ({
        id: 'n1', path: '/home/p/photo one.png', name: 'photo one.png', type: 'file', mimeType,
        permissions: { read: true, write: true },
    });

    function aHost(mimeType = 'image/png'): CoolmsImageEditorHostComponent {
        configure(mimeType);
        return TestBed.createComponent(CoolmsImageEditorHostComponent).componentInstance;
    }

    function configure(mimeType = 'image/png'): void {
        writes = vi.fn().mockResolvedValue({ contentHash: 'v2' });
        opened = vi.fn();
        history = null;
        host = { readOnly: signal(false), changed: vi.fn(), refused: vi.fn(), register: vi.fn() };
        TestBed.configureTestingModule({
            imports: [CoolmsImageEditorHostComponent],
            providers: [
                provideHttpClient(),
                provideHttpClientTesting(),
                { provide: DIALOG_DATA, useValue: { node: node(mimeType) } },
                { provide: EDITOR_HOST, useValue: host },
                { provide: Dialog, useValue: { open: opened } },
                { provide: ImageEditorHttpService, useValue: { writeVfsFile: writes } },
                { provide: ToastService, useValue: { success: () => undefined, error: () => undefined, info: () => undefined } },
                { provide: ConfirmDialogService, useValue: { confirmDiscard: () => of(true) } },
                { provide: EscCoordinatorService, useValue: { register: () => () => undefined } },
                { provide: UnsavedChangesService, useValue: { watch: () => () => undefined } },
            ],
        });
    }

    const engine = (alpha: boolean, taking: () => void = () => undefined): ImageEditorEngine => ({
        export: async () => { taking(); return new Blob(['edited']); },
        hasAlpha: () => alpha,
        canUndo: () => true,
        on: (event: string, handler: () => void) => { if (event === 'historyStateChanged') history = handler; },
        deactivateActiveTool: () => undefined,
    } as unknown as ImageEditorEngine);

    /** The editor drawn, with one tool in it, and its image read. */
    async function drawn(): Promise<{ fixture: ComponentFixture<CoolmsImageEditorHostComponent>; tool: HTMLButtonElement }> {
        configure();
        TestBed.overrideComponent(CoolmsImageEditorHostComponent, {
            remove: { imports: [CoolmsImageEditorComponent] }, add: { imports: [OneToolComponent] },
        });
        const fixture = TestBed.createComponent(CoolmsImageEditorHostComponent);
        fixture.detectChanges();
        TestBed.inject(HttpTestingController).expectOne(SOURCE).flush(new Blob(['bytes']), { headers: { ETag: '"v1"' } });
        const found = (): HTMLButtonElement | null => (fixture.nativeElement as HTMLElement).querySelector('coolms-image-editor button');
        await vi.waitFor(() => {
            fixture.detectChanges();
            expect(found()).not.toBeNull();
        });
        fixture.componentInstance.onEngineReady(engine(false));
        fixture.detectChanges();
        return { fixture, tool: found()! };
    }

    async function open(editor: CoolmsImageEditorHostComponent, alpha = false, taking?: () => void): Promise<void> {
        const opening = editor.ngOnInit();
        TestBed.inject(HttpTestingController).expectOne(SOURCE).flush(new Blob(['bytes']), { headers: { ETag: '"v1"' } });
        await opening;
        editor.onEngineReady(engine(alpha, taking));
    }

    it('reads the node as File System does: its preview, its rights, its folder', () => {
        expect(hostData({ node: node() })).toEqual({
            context: 'vfs',
            node: {
                path: '/home/p/photo one.png', id: 'n1', canWrite: true, sourceUrl: SOURCE,
                filename: 'photo one.png', mimeType: 'image/png', parentPath: '/home/p',
            },
        });
        const given = { context: 'media', asset: { uuid: 'a1' } };
        expect(hostData(given), 'a dialog\'s data is taken as it is').toBe(given);
    });

    it('shows the image alone while it is read, and the tools again at editing', async () => {
        const { fixture } = await drawn();
        const inside = (fixture.nativeElement as HTMLElement).querySelector('coolms-image-editor')!;
        // The parts by the names their components have now: one renamed would stand over the image again.
        const kinds: Type<unknown>[] = [EditorTabsComponent, SidePanelComponent, CmsEditorStatusbarComponent];
        const parts = kinds.map((part) => reflectComponentType(part)!.selector);
        for (const part of [...parts, 'canvas']) inside.appendChild(document.createElement(part));
        const seen = (): string[] => [...parts, 'canvas'].filter((part) => getComputedStyle(inside.querySelector(part)!).display !== 'none');
        expect(seen()).toEqual([...parts, 'canvas']);
        host.readOnly.set(true);
        fixture.detectChanges();
        expect(seen()).toEqual(['canvas']);
        host.readOnly.set(false);
        fixture.detectChanges();
        expect(seen()).toEqual([...parts, 'canvas']);
    });

    it('draws no bar, no Save and no Close of its own', () => {
        aHost();
        const fixture = TestBed.createComponent(CoolmsImageEditorHostComponent);
        fixture.detectChanges();
        const page = fixture.nativeElement as HTMLElement;
        expect(page.querySelector('.image-editor-host__header')).toBeNull();
        expect(page.querySelector('.image-editor-host__footer')).toBeNull();
        expect(page.querySelector('[data-test="image-editor-save"]')).toBeNull();
        expect(page.querySelector('.image-editor-host'), 'the control: the editor itself is drawn').not.toBeNull();
        TestBed.inject(HttpTestingController).match(() => true);
    });

    it('fills the area it is placed in, however wide: no width or height cap of its own', () => {
        aHost();
        const fixture = TestBed.createComponent(CoolmsImageEditorHostComponent);
        // A page wider than the dialog ever is (the dialog stops at 1600 x 900).
        const area = document.createElement('div');
        area.style.cssText = 'width: 2560px; height: 1300px; display: block';
        document.body.appendChild(area);
        area.appendChild(fixture.nativeElement as HTMLElement);
        fixture.detectChanges();
        const drawn = (fixture.nativeElement as HTMLElement).getBoundingClientRect();
        expect([drawn.width, drawn.height]).toEqual([2560, 1300]);
        area.remove();
        TestBed.inject(HttpTestingController).match(() => true);
    });

    it('registers once the image is ready, and tells the page when it is edited', async () => {
        const editor = aHost();
        await open(editor);
        expect(host.register).toHaveBeenCalledTimes(1);
        expect(host.refused).not.toHaveBeenCalled();
        history!();
        expect(host.changed).toHaveBeenCalled();
    });

    it('saves over the version the page names, without asking again, and answers the version written', async () => {
        const editor = aHost();
        await open(editor);
        const registered = host.register.mock.calls[0]![0] as HostedEditor;

        await expect(registered.save('v1')).resolves.toBe('v2');
        expect(writes.mock.lastCall![0]).toEqual(expect.objectContaining({ path: '/home/p/photo one.png', overwrite: true, ifMatch: 'v1' }));
        expect(opened, 'the bar\'s Save is the question; no dialog asks again').not.toHaveBeenCalled();
        expect(editor.state()).toBe('editing');
    });

    for (const refused of [false, true]) {
        it(`while a save is on its way no tool can be used, and all of them after it (${refused ? 'refused' : 'saved'})`, async () => {
            const { fixture, tool } = await drawn();
            const reached = (): boolean => {
                (document.activeElement as HTMLElement | null)?.blur();
                tool.focus();
                return document.activeElement === tool;
            };
            expect(reached(), 'the control: before the save').toBe(true);

            let settle: () => void = () => undefined;
            writes.mockImplementation(() => new Promise((resolve, reject) => {
                settle = () => (refused ? reject({ status: 412 }) : resolve({ contentHash: 'v2' }));
            }));
            const saving = (host.register.mock.calls[0]![0] as HostedEditor).save('v1').catch(() => 'refused');
            fixture.detectChanges();
            expect(reached(), 'while it is on its way').toBe(false);
            await vi.waitFor(() => expect(writes).toHaveBeenCalled());
            settle();
            expect(await saving).toBe(refused ? 'refused' : 'v2');
            fixture.detectChanges();
            expect(reached(), 'after it').toBe(true);
        });
    }

    it('edited while a save is on its way: the page hears of it once it edits again', async () => {
        const { fixture } = await drawn();
        writes.mockImplementation(async () => {
            history!();
            return { contentHash: 'v2' };
        });
        await (host.register.mock.calls[0]![0] as HostedEditor).save('v1');
        // The page takes the image as saved and turns to reading.
        host.readOnly.set(true);
        fixture.detectChanges();
        host.changed.mockClear();
        host.readOnly.set(false);
        fixture.detectChanges();
        expect(host.changed).toHaveBeenCalledTimes(1);
    });

    it('typing that ends as the picture is taken is in it: the page hears nothing, and hears of an edit after it', async () => {
        const editor = aHost();
        await open(editor, false, () => history!());
        const save = (host.register.mock.calls[0]![0] as HostedEditor).save;
        await save('v1');
        expect(host.changed).not.toHaveBeenCalled();

        writes.mockImplementation(async () => {
            history!();
            return { contentHash: 'v3' };
        });
        await save('v2');
        expect(host.changed, 'made while the picture was on its way').toHaveBeenCalledTimes(1);
    });

    it('all of it saved, going back to editing tells the page nothing', async () => {
        const { fixture } = await drawn();
        history!();
        await (host.register.mock.calls[0]![0] as HostedEditor).save('v1');
        host.readOnly.set(true);
        fixture.detectChanges();
        host.changed.mockClear();
        host.readOnly.set(false);
        fixture.detectChanges();
        expect(host.changed).not.toHaveBeenCalled();
    });

    it('a save the server refuses is thrown with its status; saved meanwhile carries no sentence of its own', async () => {
        const editor = aHost();
        await open(editor);
        const registered = host.register.mock.calls[0]![0] as HostedEditor;
        writes.mockRejectedValueOnce({ status: 412 });
        await expect(registered.save('v1')).rejects.toEqual(new HostedSaveRefused(412, null));
        writes.mockRejectedValueOnce({ status: 403 });
        await expect(registered.save('v1')).rejects.toEqual(new HostedSaveRefused(403, 'Save failed: permission denied (403)'));
        expect(editor.state()).toBe('editing');
    });

    it('an image it cannot write back in its own format is only shown, with the reason', async () => {
        const editor = aHost('image/gif');
        TestBed.inject(HttpTestingController).match(() => true);
        const opening = editor.ngOnInit();
        TestBed.inject(HttpTestingController)
            .expectOne('/api/v1/vfs/files/preview?path=%2Fhome%2Fp%2Fphoto%20one.png')
            .flush(new Blob(['bytes']), { headers: { ETag: '"v1"' } });
        await opening;
        editor.onEngineReady({ hasAlpha: () => false, canUndo: () => false, on: () => undefined } as unknown as ImageEditorEngine);
        expect(host.register).not.toHaveBeenCalled();
        expect(host.refused).toHaveBeenCalledWith(expect.stringContaining('PNG or JPEG'));
    });
});

describe('an image given as bytes', () => {
    it('is drawn from a data: address, which a page allows where it may not allow blob:', async () => {
        const url = await dataUrlOf(new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' }));
        expect(url).toBe('data:image/png;base64,iVBORw==');
    });
});
