export const MAX_ZOOM = 10;

/** The zoom that shows the whole document, with a margin around it. */
export function fitZoom(viewWidth: number, viewHeight: number, docWidth: number, docHeight: number): number {
  return Math.min(viewWidth / docWidth, viewHeight / docHeight) * 0.9;
}

/** The lowest zoom: 10%, or as much lower as showing the whole of a very large document takes. */
export function minZoom(viewWidth: number, viewHeight: number, docWidth: number, docHeight: number): number {
  const fit = fitZoom(viewWidth, viewHeight, docWidth, docHeight);
  return fit > 0 ? Math.min(0.1, fit) : 0.1;
}
