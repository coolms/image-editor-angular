import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { CmsToolbarEntryDirective, CmsToolbarTabComponent, CmsToolbarTabsComponent } from '@coolms/core-angular';
import { ImageEditorStateService, type SheetPanel } from '../../services/image-editor-state.service';
import { ToolRegistryService } from '../../tools/tool-registry.service';
import { IMAGE_EDITOR_TRANSLATOR } from '../../services/image-editor-host-ports';
import type { ToolDefinition, ToolGroup } from '../../core/tools';

/** The groups of tools that have a tab of their own; every other one stands on Home, after what the editor itself does. */
const OWN_TAB: readonly ToolGroup[] = ['insert', 'filter'];

/**
 * The editor's tools as tabs, as in the document and the spreadsheet editor. Home holds the history, Reset, the hand and what
 * changes the whole picture; Insert and Filters hold their groups. Which tools there are, and in which group, is the registry's
 * word. A click on a tool opens its properties at the right, a second click closes them; a tool opened by its key brings its tab.
 * A narrow editor has a View tab besides, for the image's details and its layers, which a wide one shows beside the picture.
 */
@Component({
    selector: 'coolms-image-editor-tabs',
    standalone: true,
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [CmsToolbarTabsComponent, CmsToolbarTabComponent, CmsToolbarEntryDirective, NgTemplateOutlet],
    template: `
        <ng-template #one let-tool>
            <button type="button" class="cms-tool cms-tool--words" [attr.data-tool]="tool.id" [attr.aria-pressed]="state.activeTool() === tool.id"
                    [title]="hint(tool)" [disabled]="!state.isReady()" (click)="select(tool.id)">
                <i class="bi" [class]="tool.icon" aria-hidden="true"></i>{{ t(tool.labelKey) }}
            </button>
        </ng-template>
        <cms-toolbar-tabs [label]="t('imageEditor.tabs.title')" [moreLabel]="t('imageEditor.tabs.more')" [hideLabel]="t('imageEditor.tabs.hide')"
                          [showLabel]="t('imageEditor.tabs.show')" [(chosen)]="tab" [(folded)]="folded">
            <cms-toolbar-tab name="home" [label]="t('imageEditor.tabs.home')" [leaves]="['hand', 'reset']">
                <ng-template cmsToolbarEntry="history">
                    <button type="button" class="cms-tool" data-test="image-undo" [title]="t('imageEditor.tabs.undo')" [attr.aria-label]="t('imageEditor.tabs.undo')"
                            [disabled]="!state.canUndo()" (click)="undo()"><i class="bi bi-arrow-counterclockwise" aria-hidden="true"></i></button>
                </ng-template>
                <ng-template cmsToolbarEntry="history">
                    <button type="button" class="cms-tool" data-test="image-redo" [title]="t('imageEditor.tabs.redo')" [attr.aria-label]="t('imageEditor.tabs.redo')"
                            [disabled]="!state.canRedo()" (click)="redo()"><i class="bi bi-arrow-clockwise" aria-hidden="true"></i></button>
                </ng-template>
                @for (tool of home(); track tool.id) {
                    <ng-template [cmsToolbarEntry]="tool.group"><ng-container [ngTemplateOutlet]="one" [ngTemplateOutletContext]="{ $implicit: tool }" /></ng-template>
                }
                <ng-template cmsToolbarEntry="hand">
                    <button type="button" class="cms-tool" data-test="image-hand" [title]="t('imageEditor.tabs.hand')" [attr.aria-label]="t('imageEditor.tabs.hand')"
                            [attr.aria-pressed]="state.handToolActive()" [disabled]="!state.isReady()" (click)="state.toggleHandTool()"><i class="bi bi-hand-index" aria-hidden="true"></i></button>
                </ng-template>
                <!-- In a narrow editor it stands with the image's details. -->
                @if (!narrow()) {
                    <ng-template cmsToolbarEntry="reset">
                        <button type="button" class="cms-tool cms-tool--words" data-test="image-reset" [title]="t('imageEditor.panel.reset')"
                                [disabled]="!state.canUndo()" (click)="state.reset()"><i class="bi bi-skip-backward" aria-hidden="true"></i>{{ t('imageEditor.tabs.reset') }}</button>
                    </ng-template>
                }
            </cms-toolbar-tab>
            @for (group of groups(); track group.group) {
                <cms-toolbar-tab [name]="group.group" [label]="t(group.labelKey)">
                    @for (tool of group.tools; track tool.id) {
                        <ng-template [cmsToolbarEntry]="tool.group"><ng-container [ngTemplateOutlet]="one" [ngTemplateOutletContext]="{ $implicit: tool }" /></ng-template>
                    }
                </cms-toolbar-tab>
            }
            @if (narrow()) {
                <cms-toolbar-tab name="view" [label]="t('imageEditor.tabs.view')">
                    @for (panel of panels; track panel.id) {
                        <ng-template cmsToolbarEntry="view">
                            <button type="button" class="cms-tool cms-tool--words" [attr.data-panel]="panel.id" [attr.aria-pressed]="state.sheetPanel() === panel.id"
                                    [title]="t(panel.labelKey)" [disabled]="!state.isReady()" (click)="state.toggleSheetPanel(panel.id)">
                                <i class="bi" [class]="panel.icon" aria-hidden="true"></i>{{ t(panel.labelKey) }}
                            </button>
                        </ng-template>
                    }
                </cms-toolbar-tab>
            }
        </cms-toolbar-tabs>
    `,
    // The names and the row of tools are places of the editor's own column: on a phone the names stand at its bottom.
    styles: [':host { display: contents; }'],
})
export class EditorTabsComponent {
    protected readonly state = inject(ImageEditorStateService);
    protected readonly t = inject(IMAGE_EDITOR_TRANSLATOR);
    private readonly registry = inject(ToolRegistryService);

    /** The editor is as narrow as a phone. */
    readonly narrow = input(false);

    readonly tab = signal<string | null>(null);
    readonly folded = signal(false);

    protected readonly groups = computed(() => this.registry.groups().filter((group) => OWN_TAB.includes(group.group)));
    protected readonly home = computed(() => this.registry.groups().filter((group) => !OWN_TAB.includes(group.group)).flatMap((group) => group.tools));

    /** What a narrow editor opens besides the tools. */
    protected readonly panels: readonly { readonly id: SheetPanel; readonly labelKey: string; readonly icon: string }[] = [
        { id: 'details', labelKey: 'imageEditor.panel.details', icon: 'bi-info-circle' },
        { id: 'layers', labelKey: 'imageEditor.tool.layers', icon: 'bi-layers' },
    ];

    constructor() {
        // The tool in use is always in view: opened by its key, it brings the tab it stands on.
        effect(() => {
            const id = this.state.activeTool();
            const tool = id === null ? undefined : untracked(() => this.registry.get(id));
            if (tool !== undefined) this.tab.set(OWN_TAB.includes(tool.group) ? tool.group : 'home');
        });
    }

    protected select(id: string): void {
        this.state.setActiveTool(this.state.activeTool() === id ? null : id);
    }

    /** A tool's hint: its name, and its key when it has one. */
    protected hint(tool: ToolDefinition): string {
        const name = this.t(tool.labelKey);
        return tool.shortcut === undefined ? name : this.t('imageEditor.tabs.shortcut', { name, key: tool.shortcut.toUpperCase() });
    }

    protected async undo(): Promise<void> {
        await this.state.engine()?.undo();
    }

    protected async redo(): Promise<void> {
        await this.state.engine()?.redo();
    }
}
