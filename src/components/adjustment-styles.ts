import { css } from 'lit';
import type { Channel } from '../engine/adjustments.js';

/** What a channel's curve and histogram are drawn in, light enough for the dark field. */
export const CHANNEL_COLOURS: Record<Channel, string> = { rgb: '#e4e4e4', red: '#ff6b66', green: '#5fcf6a', blue: '#6ea2ff' };

/** Rows, fields and buttons of the editor of adjustments, 26 px high, or 36 for fingers. */
export const adjustmentFieldStyles = css`
  :host {
    --row: 26px;
  }

  @media (pointer: coarse) {
    :host {
      --row: 36px;
    }
  }

  .row {
    display: flex;
    flex: none;
    align-items: center;
    gap: 6px;
    height: var(--row);
  }

  .button,
  .number {
    box-sizing: border-box;
    height: var(--row);
    margin: 0;
    border: 1px solid #555;
    border-radius: 4px;
    background: #444;
    color: #ddd;
    font: inherit;
  }

  .button {
    display: flex;
    flex: 1;
    align-items: center;
    justify-content: center;
    padding: 0 6px;
    cursor: pointer;
    touch-action: manipulation;
  }

  @media (hover: hover) {
    .button:hover:not([aria-disabled='true'], .on) {
      background: #555;
      color: #fff;
    }
  }

  .button.on {
    border-color: #5b8cf7;
    background: #5b8cf7;
    color: #fff;
  }

  /* Not :disabled, or the keyboard would lose its place. */
  .button[aria-disabled='true'] {
    opacity: 0.4;
    cursor: default;
  }

  .button.icon {
    flex: none;
    width: max(28px, var(--row));
    padding: 0;
  }

  .button svg {
    width: 16px;
    height: 16px;
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .number {
    width: 46px;
    padding: 0 2px;
    text-align: center;
    appearance: textfield;
    -moz-appearance: textfield;
  }

  .number::-webkit-inner-spin-button,
  .number::-webkit-outer-spin-button {
    margin: 0;
    appearance: none;
  }

  .number:disabled {
    opacity: 0.4;
  }

  /* An iPhone zooms the page for a field with smaller type. */
  @media (pointer: coarse) {
    .number {
      font-size: 16px;
    }
  }

  .button:focus-visible,
  .number:focus-visible,
  .point:focus-visible,
  input:focus-visible {
    outline: 2px solid #5b8cf7;
    outline-offset: 1px;
  }

  .button.on:focus-visible {
    outline-color: #fff;
  }

  .graph {
    position: relative;
    box-sizing: border-box;
    border: 1px solid #555;
    background: #1e1e1e;
    touch-action: none;
  }

  .graph svg {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
  }

  .graph path {
    vector-effect: non-scaling-stroke;
  }

  .histogram {
    opacity: 0.28;
  }

  .grid {
    fill: none;
    stroke: #444;
  }

  .line {
    fill: none;
    stroke-width: 1.5;
  }

  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
`;
