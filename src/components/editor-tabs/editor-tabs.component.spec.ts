import { vi } from 'vitest';
import { Component, signal, type WritableSignal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { EditorTabsComponent } from './editor-tabs.component';
import { ImageEditorStateService } from '../../services/image-editor-state.service';
import { ToolRegistryService } from '../../tools/tool-registry.service';

@Component({ standalone: true, template: '' })
class NoPropertiesComponent {}

/**
 * The tools as tabs, as in the other editors: Home with the history and what changes the whole picture, a tab for what is
 * inserted and one for the filters. Every tool of the registry stands on one of them, with its name and its key as the hint.
 */
describe('EditorTabsComponent: the image tools on tabs', () => {
    let fixture: ComponentFixture<EditorTabsComponent>;
    let active: WritableSignal<string | null>;
    let sheet: WritableSignal<string | null>;
    const undo = vi.fn(async () => undefined), reset = vi.fn(async () => undefined);

    async function settle(): Promise<void> {
        for (let i = 0; i < 4; i++) {
            fixture.detectChanges();
            await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
        }
    }

    async function build(narrow = false): Promise<void> {
        active = signal<string | null>(null);
        sheet = signal<string | null>(null);
        undo.mockClear(); reset.mockClear();
        TestBed.configureTestingModule({
            imports: [EditorTabsComponent],
            providers: [{
                provide: ImageEditorStateService,
                useValue: {
                    activeTool: active, setActiveTool: (id: string | null) => active.set(id), isReady: signal(true), canUndo: signal(true), canRedo: signal(false),
                    handToolActive: signal(false), toggleHandTool: vi.fn(), engine: () => ({ undo }), reset, sheetPanel: sheet, toggleSheetPanel: (id: string) => sheet.set(id),
                },
            }],
        });
        const registry = TestBed.inject(ToolRegistryService);
        for (const [id, icon, group, shortcut] of [['crop', 'bi-crop', 'transform', 'c'], ['text', 'bi-fonts', 'insert', 't'], ['filter-blur', 'bi-cloud', 'filter', undefined], ['stack', 'bi-layers', 'layers', undefined]] as const) {
            registry.register({ id, labelKey: id === 'stack' ? 'imageEditor.tool.layers' : `imageEditor.tool.${id}`, icon, group, order: 10, shortcut, component: NoPropertiesComponent });
        }
        fixture = TestBed.createComponent(EditorTabsComponent);
        fixture.componentRef.setInput('narrow', narrow);
        const host = fixture.nativeElement as HTMLElement;
        const frame = document.createElement('div');
        frame.className = 'frame';
        frame.style.cssText = `display: flex; flex-direction: column; width: ${narrow ? 390 : 1200}px`;
        document.body.appendChild(frame).appendChild(host);
        await settle();
    }
    afterEach(() => document.querySelectorAll('.frame').forEach((one) => one.remove()));

    const el = (): HTMLElement => fixture.nativeElement as HTMLElement;
    const tabs = (): string[] => [...el().querySelectorAll('[role="tab"]')].map((tab) => tab.textContent!.trim());
    const inUse = (): string => el().querySelector('[role="tab"][aria-selected="true"]')!.textContent!.trim();
    const tools = (): (string | undefined)[] => [...el().querySelectorAll<HTMLElement>('.cms-toolbar-row__entry button')].map((b) => b.dataset['tool'] ?? b.dataset['panel'] ?? b.dataset['test']);
    const tool = (id: string): HTMLButtonElement => el().querySelector<HTMLButtonElement>(`.cms-toolbar-row__entry [data-tool="${id}"]`)!;
    async function press(what: HTMLElement): Promise<void> {
        what.click();
        await settle();
    }
    const tab = (name: string): HTMLElement => el().querySelector<HTMLElement>(`[data-tab="${name}"]`)!;

    it('puts every tool on one tab: the history and the whole picture on Home, what is inserted and the filters on their own', async () => {
        await build();
        expect([tabs(), inUse()]).toEqual([['Home', 'Insert', 'Filters'], 'Home']);
        expect(tools(), 'a group with no tab of its own is not lost').toEqual(['image-undo', 'image-redo', 'crop', 'stack', 'image-hand', 'image-reset']);
        await press(tab('insert'));
        expect(tools()).toEqual(['text']);
        await press(tab('filter'));
        expect(tools()).toEqual(['filter-blur']);
        expect([tool('filter-blur').textContent!.trim(), tool('filter-blur').title], 'no key: the name alone').toEqual(['Blur', 'Blur']);
        await press(tab('home'));
        expect([tool('crop').textContent!.trim(), tool('crop').title]).toEqual(['Crop', 'Crop (C)']);
        expect([...el().querySelectorAll<HTMLElement>('.cms-toolbar-row__entry button')].every((b) => b.title !== ''), 'a hint on every tool').toBe(true);
    });

    it('opens a tool with a click, closes it with a second one, and brings the tab of a tool opened by its key', async () => {
        await build();
        await press(tool('crop'));
        expect([active(), tool('crop').getAttribute('aria-pressed')]).toEqual(['crop', 'true']);
        await press(tool('crop'));
        expect(active()).toBeNull();
        active.set('text');
        await settle();
        expect([inUse(), tool('text').getAttribute('aria-pressed')]).toEqual(['Insert', 'true']);
        await press(tab('home'));
        expect([inUse(), active()], 'another tab is looked at while the tool stays open').toEqual(['Home', 'text']);
    });

    it('undoes and resets from Home; what cannot be done now is not pressed', async () => {
        await build();
        const button = (name: string): HTMLButtonElement => el().querySelector<HTMLButtonElement>(`.cms-toolbar-row__entry [data-test="${name}"]`)!;
        await press(button('image-undo'));
        await press(button('image-reset'));
        expect([undo.mock.calls.length, reset.mock.calls.length, button('image-redo').disabled]).toEqual([1, 1, true]);
    });

    it('in a narrow editor has a View tab for the details and the layers', async () => {
        await build(true);
        expect(tabs()).toEqual(['Home', 'Insert', 'Filters', 'View']);
        expect(tools(), 'Reset stands with the details').toEqual(['image-undo', 'image-redo', 'crop', 'stack', 'image-hand']);
        await press(tab('view'));
        expect(tools()).toEqual(['details', 'layers']);
        await press(el().querySelector<HTMLElement>('[data-panel="layers"]')!);
        expect(sheet()).toBe('layers');
    });
});
