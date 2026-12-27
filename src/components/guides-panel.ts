import { html, css, svg, nothing, type TemplateResult } from 'lit';
import { live } from 'lit/directives/live.js';
import type { DrawingContextValue } from '../contexts/drawing-context.js';
import {
  GUIDE_KINDS, MAX_GUIDE_POINT, MAX_GUIDE_SPACING, MIN_GUIDE_SPACING, NO_GUIDES, isGrid, maxGuideAngle, withPlacement,
  type GuideKind, type GuideSettings, type Placement,
} from '../engine/guides.js';
import { leaveByEnter, selectWhenPressed } from '../utils/focus-editor.js';
import { SYMMETRY_SHORTCUT, usesSymmetry } from './symmetry-overlay.js';
import { resetIcon, symmetryIcons, symmetryLabels, symmetryOf } from './symmetry-panel.js';
import './symmetry-preview.js';

const icon = (body: ReturnType<typeof svg>) => svg`
  <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

/** The lines of each kind, drawn small. */
export const guideIcons: Record<GuideKind | 'off', ReturnType<typeof svg>> = {
  off: icon(svg`<circle cx="12" cy="12" r="8" stroke-width="2"/><path d="M6.5 17.5l11-11" stroke-width="2"/>`),
  one: icon(svg`<path d="M2 9h20" stroke-dasharray="2 3"/><path d="M12 9L3 21M12 9l9 12M12 9v12"/><circle cx="12" cy="9" r="1.5" fill="currentColor"/>`),
  two: icon(svg`<path d="M2 9h20" stroke-dasharray="2 3"/><path d="M12 5.5v13M2 9l10-3.5L22 9M2 9l10 9.5L22 9"/>`),
  three: icon(svg`<path d="M2 6h20" stroke-dasharray="2 3"/><path d="M2 6l10 7.5L22 6M12 22l-6-13M12 22l6-13M12 22v-8.5"/>`),
  grid: icon(svg`<path d="M3 3h18v18H3zM9 3v18M15 3v18M3 9h18M3 15h18"/>`),
  isometric: icon(svg`<path d="M12 2.5l8.25 4.75v9.5L12 21.5l-8.25-4.75v-9.5zM12 12l8.25-4.75M12 12L3.75 7.25M12 12v9.5"/>`),
};

/** What a kind is called where nothing else says that it is one of guides. */
export const guideNames: Record<GuideKind, string> = {
  one: '1-point perspective',
  two: '2-point perspective',
  three: '3-point perspective',
  grid: 'Grid',
  isometric: 'Isometric grid',
};

const tileLabels: Record<GuideKind | 'off', string> = { off: 'Off', one: '1-point', two: '2-point', three: '3-point', grid: 'Grid', isometric: 'Isometric' };

const descriptions: Record<GuideKind | 'off', string> = {
  off: 'Draw without perspective or a grid',
  one: 'Lines run to one point, as when you look straight down a street',
  two: 'Lines run to two points, as when you look at the corner of a house',
  three: 'Lines run to three points, as when you look down on a house',
  grid: 'Lines across and down, for squares',
  isometric: 'Lines three ways, for boxes without perspective',
};

/** The settings in a context value; off where a host or a test leaves them out. */
export function guidesOf(ctx: DrawingContextValue | undefined): GuideSettings {
  return ctx?.state?.guides ?? NO_GUIDES;
}

/** Whether they are on and what is drawn now has to do with them. */
export function guidesInUse(ctx: DrawingContextValue | undefined): boolean {
  return !!ctx?.state && guidesOf(ctx).on && !ctx.state.childMode && usesSymmetry(ctx.state.activeTool);
}

/** What the bar's button for symmetry and guides shows and says: the tooltip has the shortcuts, and `label` is for screen readers. */
export function linesButton(ctx: DrawingContextValue | undefined): { on: boolean; icon: ReturnType<typeof svg>; title: string; label: string } {
  const { mode } = symmetryOf(ctx), { on, kind } = guidesOf(ctx), mirrors = mode !== 'off', key = SYMMETRY_SHORTCUT.toUpperCase();
  const title = `Symmetry${mirrors ? `: ${symmetryLabels[mode]}` : ''} (${key} turns it ${mirrors ? 'off' : 'on'}) and guides${on ? `: ${guideNames[kind]}` : ''} (Shift+${key} turns them ${on ? 'off' : 'on'})`;
  return {
    on: mirrors || on,
    icon: mirrors ? symmetryIcons[mode] : on ? guideIcons[kind] : symmetryIcons.horizontal,
    title,
    label: mirrors || on ? title : 'Symmetry and guides',
  };
}

/** How near (degrees) a dragged angle jumps back to none. */
const ANGLE_SNAP = 2;
/** The spacing slider goes in equal steps from one doubling to the next, or its first tenth would be all that is ever used. */
const STEPS_PER_DOUBLING = 16;
const SPACING_STEPS = STEPS_PER_DOUBLING * Math.log2(MAX_GUIDE_SPACING / MIN_GUIDE_SPACING);
const toTenth = (n: number): number => Math.round(n * 10) / 10 + 0;

function spacingAt(step: number): number {
  const spacing = MIN_GUIDE_SPACING * 2 ** (step / STEPS_PER_DOUBLING);
  return spacing < 32 ? toTenth(spacing) : Math.round(spacing);
}

const stepAt = (spacing: number): number => Math.round(STEPS_PER_DOUBLING * Math.log2(spacing / MIN_GUIDE_SPACING));

/** The slider's angle: dragged, it catches at 0; the arrow keys reach every degree. */
function angleFrom(input: HTMLInputElement): number {
  const angle = Number(input.value);
  return input.dataset.dragged !== undefined && Math.abs(angle) <= ANGLE_SNAP ? 0 : angle;
}

const HINTS: Record<GuideKind, string | null> = {
  one: 'Rectangles: drag along a line to the point for the floor or a side wall, across it for the wall in front.',
  two: 'Rectangles: drag level for the floor, slanted for a wall.',
  three: 'Rectangles: drag level for the floor, slanted for a wall.',
  grid: null,
  isometric: 'Rectangles: drag level for the top, slanted for a side.',
};

/** The settings of the guides, for the desktop panel and the phone's tool sheet. `onEdit` runs as "Edit points" hands over to the canvas. */
export function renderGuideControls(ctx: DrawingContextValue, onEdit: () => void): TemplateResult {
  const s = guidesOf(ctx), placement = s.on ? s.placed[s.kind] : undefined, hint = HINTS[s.kind];
  const place = (change: Partial<Placement>) => ctx.setGuides({ placed: withPlacement(s, change).placed });
  const movePoint = (i: number, change: { x?: number; y?: number }) => place({ points: placement!.points.map((p, k) => (k === i ? { ...p, ...change } : p)) });

  /**
   * A field for a number, which takes effect as it is left, and by Enter, which stays in the bar's panel, as leaving that
   * would close it. What is no number, or is what it says already, changes nothing.
   */
  const field = (label: string, value: number, unit: string, [min, max]: readonly [number, number], change: (n: number) => void) => html`
    <input class="guide-number" type="number" min=${min} max=${max} step="any" aria-label=${label} title=${`${label}, in ${unit}`} .value=${live(String(toTenth(value)))}
      @pointerdown=${selectWhenPressed} @keydown=${ctx.isMobile ? leaveByEnter : nothing}
      @change=${(e: Event) => {
        const input = e.target as HTMLInputElement, typed = input.valueAsNumber;
        if (!Number.isFinite(typed) || typed === toTenth(value)) input.value = String(toTenth(value));
        else change(typed);
      }} />`;
  const far = [-MAX_GUIDE_POINT, MAX_GUIDE_POINT] as const;
  const preview = () => html`<symmetry-preview .layers=${ctx.state.layers} .drawSmall=${ctx.drawSmall} .symmetry=${ctx.state.symmetry} .guides=${s}
    .docWidth=${ctx.state.documentWidth} .docHeight=${ctx.state.documentHeight}></symmetry-preview>`;
  const spacingAndAngle = (placement: Placement) => html`
    <div class="symmetry-row">
      <label for="guide-spacing">Spacing</label>
      <input id="guide-spacing" type="range" min="0" max=${SPACING_STEPS} step="1" .value=${live(String(stepAt(placement.spacing)))}
        aria-valuetext=${`${toTenth(placement.spacing)} pixels`}
        @input=${(e: Event) => place({ spacing: spacingAt(Number((e.target as HTMLInputElement).value)) })} />
      ${field('Spacing', placement.spacing, 'pixels', [MIN_GUIDE_SPACING, MAX_GUIDE_SPACING], spacing => place({ spacing }))}
    </div>
    <div class="symmetry-row">
      <label for="guide-angle">Angle</label>
      <input id="guide-angle" type="range" min=${-maxGuideAngle(s.kind)} max=${maxGuideAngle(s.kind)} step="1" .value=${live(String(Math.round(placement.angle)))}
        title="Turns the lines"
        aria-valuetext=${`${Math.round(placement.angle)} degrees`}
        @pointerdown=${(e: Event) => { (e.target as HTMLElement).dataset.dragged = ''; }}
        @keydown=${(e: Event) => { delete (e.target as HTMLElement).dataset.dragged; }}
        @input=${(e: Event) => place({ angle: angleFrom(e.target as HTMLInputElement) })} />
      <span class="size-value">${Math.round(placement.angle)}\u00b0</span>
      <button class="symmetry-reset" title="Straight again (0\u00b0)" aria-label="Reset the angle of the lines"
        ?disabled=${!placement.angle} @click=${() => place({ angle: 0 })}>${resetIcon}</button>
    </div>`;
  const points = (placement: Placement) => html`
    ${placement.points.map(({ x, y }, i) => {
      const name = placement.points.length === 1 ? 'Point' : `Point ${i + 1}`;
      return html`
        <div class="symmetry-row guide-point">
          <span class="guide-label">${name}</span>
          <span class="guide-field">X ${field(`${name}, X`, x, 'pixels', far, n => movePoint(i, { x: n }))}</span>
          <span class="guide-field">Y ${field(`${name}, Y`, y, 'pixels', far, n => movePoint(i, { y: n }))}</span>
        </div>
      `;
    })}
    ${s.kind === 'one' ? html`
      <div class="symmetry-row guide-point">
        <span class="guide-label">Horizon</span>
        <span class="guide-field">${field('Lean of the horizon', placement.angle, 'degrees', [-90, 90], angle => place({ angle }))}\u00b0</span>
      </div>
    ` : nothing}`;
  const edit = () => html`
    <div class="symmetry-row">
      <button class="symmetry-btn" title="Drag the points on the drawing, and far beside it" @click=${() => { onEdit(); ctx.editGuidePoints(); }}>Edit points</button>
    </div>`;
  const checks = () => html`
    <div class="symmetry-row symmetry-checks">
      <label class="checkbox-label symmetry-check" title="The lines on the drawing (they are never exported)">
        <input type="checkbox" .checked=${live(s.lines)} @change=${(e: Event) => ctx.setGuides({ lines: (e.target as HTMLInputElement).checked })} />
        Show lines
      </label>
      <label class="checkbox-label symmetry-check" title="Strokes, lines, rectangles and ellipses go along the lines, shown or not. Hold Shift as you begin for the other way round">
        <input type="checkbox" .checked=${live(s.follow)} @change=${(e: Event) => ctx.setGuides({ follow: (e.target as HTMLInputElement).checked })} />
        Follow
      </label>
    </div>`;

  // On the phone the points' numbers, which can be long, have the sheet's width, and what is short goes beside the picture.
  return html`
    <div class="symmetry-tiles guide-tiles" role="group" aria-label="Perspective and grids">
      ${(['off', ...GUIDE_KINDS] as const).map(kind => {
        const chosen = kind === 'off' ? !s.on : s.on && s.kind === kind;
        return html`
          <button class="symmetry-tile ${chosen ? 'active' : ''}" data-guide=${kind} title=${descriptions[kind]}
            aria-label=${kind === 'off' ? 'Off' : guideNames[kind]} aria-pressed=${chosen ? 'true' : 'false'}
            @click=${() => ctx.setGuides(kind === 'off' ? { on: false } : { on: true, kind })}>
            ${guideIcons[kind]}
            <span>${tileLabels[kind]}</span>
          </button>
        `;
      })}
    </div>
    ${placement ? html`
      ${ctx.isMobile && !isGrid(s.kind) ? html`
        <div class="symmetry-adjust">${preview()}<div class="symmetry-sliders guide-beside">${edit()}${checks()}</div></div>
        <div class="symmetry-sliders">${points(placement)}</div>
      ` : html`
        <div class="symmetry-adjust">
          ${ctx.isMobile ? preview() : nothing}
          <div class="symmetry-sliders">${isGrid(s.kind) ? spacingAndAngle(placement) : points(placement)}</div>
        </div>
        ${isGrid(s.kind) ? nothing : edit()}
        ${checks()}
      `}
      ${s.follow && hint ? html`<p class="guide-hint">${hint}</p>` : nothing}
    ` : nothing}
  `;
}

export const guideStyles = css`
  .guide-tiles {
    grid-template-columns: repeat(5, minmax(0, 1fr)) minmax(0, 1.3fr);
  }

  .guide-label {
    flex: none;
    min-width: 3.25rem;
    color: #ccc;
    font-size: 0.8125rem;
  }

  .guide-field {
    display: flex;
    flex: 0 1 auto;
    align-items: center;
    gap: 0.25rem;
    min-width: 0;
    color: #aaa;
    font-size: 0.75rem;
  }

  .guide-number {
    box-sizing: border-box;
    flex: 0 1 auto;
    width: 5rem;
    min-width: 0;
    padding: 0.25rem 0.375rem;
    border: 1px solid #555;
    border-radius: 0.25rem;
    background: #333;
    color: #eee;
    font-family: inherit;
    font-size: 0.8125rem;
    font-variant-numeric: tabular-nums;
  }

  .guide-number:focus-visible {
    outline: 2px solid #9dbbff;
    outline-offset: 0;
  }

  .guide-hint {
    margin: 0;
    color: #aaa;
    font-size: 0.75rem;
    line-height: 1.4;
  }

  .symmetry-sliders.guide-beside .symmetry-row {
    flex-wrap: wrap;
  }

  :host([mobile]) .guide-number {
    width: 4.75rem;
    min-height: 2.75rem;
    font-size: 1rem;
  }

  :host([mobile]) .guide-point .guide-number {
    width: 5.5rem;
  }
`;
