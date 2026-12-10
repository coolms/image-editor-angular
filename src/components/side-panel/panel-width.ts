import { InjectionToken } from '@angular/core';

/** The side panel's width when nobody chose another. */
export const SIDE_PANEL_DEFAULT_WIDTH = 400;
/** The narrowest the side panel is dragged to. */
export const SIDE_PANEL_MIN_WIDTH = 280;
/** The widest the side panel is dragged to. */
export const SIDE_PANEL_MAX_WIDTH = 720;
/** How far one arrow key moves the panel's edge. */
export const SIDE_PANEL_KEY_STEP = 16;

/**
 * Where the host keeps the side panel's width for the person (the console: the person's preferences on the server,
 * where its other panel widths are kept). Without one, the panel opens at its default and forgets a width chosen.
 */
export interface SidePanelWidthStore {
    load(): number | null;
    save(width: number): void;
}

export const IMAGE_EDITOR_SIDE_PANEL_WIDTH = new InjectionToken<SidePanelWidthStore>('IMAGE_EDITOR_SIDE_PANEL_WIDTH');

/** A width within the panel's limits, in whole pixels. */
export function clampSidePanelWidth(width: number): number {
    if (!Number.isFinite(width)) return SIDE_PANEL_DEFAULT_WIDTH;
    return Math.round(Math.min(SIDE_PANEL_MAX_WIDTH, Math.max(SIDE_PANEL_MIN_WIDTH, width)));
}
