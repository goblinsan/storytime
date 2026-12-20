import { createContext } from 'react';
import type { TreeNode } from './api';

/**
 * The names a record in the universe's new view can be tied to from its own
 * panel: the places, each with how deep it sits inside others (so a list of
 * them can show the nesting), and the creatures. The view page fills this from
 * the tree it already holds, so a panel that offers "add a place" does not ask
 * the server again for something the page is already showing on its left.
 */
export interface ViewNames {
  places: Array<{ id: string; name: string; depth: number }>;
  creatures: Array<{ id: string; name: string }>;
  /** The events, nested as the timeline nests them; the societies and the characters, by name. */
  events: Array<{ id: string; name: string; depth: number }>;
  societies: Array<{ id: string; name: string }>;
  characters: Array<{ id: string; name: string }>;
}

export const ViewNamesContext = createContext<ViewNames>({ places: [], creatures: [], events: [], societies: [], characters: [] });

/** A nested list, flattened in the order the tree shows it, each with its depth. */
export const flattened = (nodes: TreeNode[], depth = 0): Array<{ id: string; name: string; depth: number }> => (
  nodes.flatMap((n) => [{ id: n.id, name: n.name, depth }, ...flattened(n.children ?? [], depth + 1)])
);
