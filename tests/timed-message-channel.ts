/**
 * Stands in for `MessageChannel`, with timers for messages: fake timers can
 * drive what sends itself one after another, and real ones get their turn
 * between, which Node gives them only after a thousand messages.
 */
export class TimedMessageChannel {
  port1 = { onmessage: null as (() => void) | null, close: () => {} };
  port2 = { postMessage: () => { setTimeout(() => this.port1.onmessage?.(), 0); }, close: () => {} };
}
