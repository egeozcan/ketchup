import { stackTree, type StackItem } from '../src/engine/layer-tree.ts';
import type { Layer } from '../src/types.ts';
import { makeGroup } from './helpers.ts';

// Stacks of layers in one line, bottom first: `paper g[a+b inner[c]]+d top` is
// a group between two layers, with d clipped to it, and in it a, with b
// clipped to that, and another group.

/** The layers a line of text says there are, in groups and clipped as it says; `layer` makes those with pixels. */
export function stackOf(text: string, layer: (id: string) => Layer): Layer[] {
  const layers: Layer[] = [], tokens = text.match(/[^\s[\]+]+|[[\]+]/g) ?? [];
  const list = (parent?: string) => {
    let clipped = false;
    for (let token = tokens.shift(); token !== undefined && token !== ']'; token = tokens.shift()) {
      if (token === '+') {
        clipped = true;
        continue;
      }
      let made: Layer;
      if (tokens[0] === '[') {
        tokens.shift();
        list(token);
        made = makeGroup(token);
      } else {
        made = layer(token);
      }
      layers.push({ ...made, ...(parent === undefined ? {} : { parent }), ...(clipped ? { clipped } : {}) } as Layer);
      clipped = false;
    }
  };
  list();
  return layers;
}

/** The line that says how these stand; by name where `by` says so. */
export function textOf(layers: readonly Layer[], by: 'id' | 'name' = 'id'): string {
  const drawn = (items: readonly StackItem[]): string => items.map(({ layer, children, clipped }) => (
    layer[by] + (layer.kind === 'group' ? `[${drawn(children)}]` : '') + clipped.map(over => `+${drawn([over])}`).join(''))).join(' ');
  return drawn(stackTree(layers));
}
