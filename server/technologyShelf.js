/**
 * The shelf a technology sits on in the universe's list: a vehicle, a
 * medicine, a weapon, or none of them. From the operator: "technologies could
 * also contain sub categories of Vehicles, Medicine, and Weapons".
 *
 * It is read from the technology's Kind, by how the Kind begins: "Vehicle:
 * cybernetics" is on the vehicles' shelf and its own kind is still
 * "cybernetics". That is a convention in the words and not a column of its
 * own, on purpose: a new column is a database update, and an installed
 * Contesora Desk refuses a database newer than itself (it could not bring an
 * away copy back until it was updated too). Written this way the shelf needs
 * no update, shows in the old Technologies page as part of the Kind, and can
 * be lifted into a column on a day the operator chooses.
 */
export const SHELVES = ['vehicle', 'medicine', 'weapon'];

/** A Kind that begins with a shelf's word: "Vehicle", "Weapons: orbital", "medicine - field". Not "weaponized plague". */
const LEADS = /^\s*(vehicle|medicine|weapon)s?\b\s*[:;,-]?\s*/i;

/** The shelf a Kind puts its technology on ('' for none), and the rest of the Kind's words. */
export function shelfOf(kind) {
  const said = String(kind ?? '');
  const lead = said.match(LEADS);
  return lead ? { shelf: lead[1].toLowerCase(), rest: said.slice(lead[0].length).trim() } : { shelf: '', rest: said.trim() };
}

/** A Kind put on a shelf, or taken off every shelf ('' ), with its own words kept as they were. */
export function onShelf(kind, shelf) {
  const { rest } = shelfOf(kind);
  if (!shelf) return rest;
  const word = `${shelf[0].toUpperCase()}${shelf.slice(1)}`;
  return rest ? `${word}: ${rest}` : word;
}
