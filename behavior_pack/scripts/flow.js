// How one cell flows. The rules follow Custom Fluid by FonnyFofo, which compared them
// with vanilla water (MIT, see LICENSE-custom-fluid.txt).
import { FALLING, OPEN, SOURCE, UNLOADED, isFluid, toKey } from "./cells.js";

const THINNEST_LEVEL = 7;
/** Vanilla looks this many steps past the neighbour for a place to fall. */
const DROP_SEARCH_STEPS = 4;
/** North, east, south, west. The index is the bit in a set of directions. */
const SIDES = [[0, -1], [1, 0], [0, 1], [-1, 0]];
const ALL_SIDES = 0b1111;

/** A falling cell feeds its neighbours like a source. */
const getStrength = (cell) => (cell === FALLING ? SOURCE : cell);

function canFall(cells, x, y, z) {
  const below = cells.get(x, y - 1, z);
  return below === OPEN || isFluid(below);
}

/** The directions that start a shortest way to a drop, or all open ones without a drop nearby. */
function findDirections(cells, x, y, z) {
  const seen = new Map();
  let ring = [];
  let found = 0;
  let open = 0;

  function reach(cellX, cellZ, directions, distance, next) {
    const key = toKey(cellX, y, cellZ);
    const known = seen.get(key);
    if (known) {
      // Ways of equal length keep all their directions
      if (known.distance === distance) known.directions |= directions;
      return;
    }
    const cell = cells.get(cellX, y, cellZ);
    const entry = { x: cellX, z: cellZ, distance, directions, drops: false };
    seen.set(key, entry);
    if (cell !== OPEN && !(isFluid(cell) && cell !== SOURCE)) {
      entry.directions = 0;
      return;
    }
    entry.drops = canFall(cells, cellX, y, cellZ);
    next.push(entry);
  }

  SIDES.forEach(([dx, dz], index) => {
    const neighbor = cells.get(x + dx, y, z + dz);
    if (neighbor === OPEN || isFluid(neighbor)) {
      open |= 1 << index;
      reach(x + dx, z + dz, 1 << index, 1, ring);
    }
  });
  for (let distance = 1; ring.length > 0; distance++) {
    for (const entry of ring) {
      if (entry.drops) found |= entry.directions;
    }
    if (found || distance > DROP_SEARCH_STEPS) break;
    const next = [];
    for (const entry of ring) {
      for (const [dx, dz] of SIDES) {
        reach(entry.x + dx, entry.z + dz, entry.directions, distance + 1, next);
      }
    }
    ring = next;
  }
  return found || open;
}

/** What the cell should be from what surrounds it, or OPEN when nothing feeds it any more. */
function findLevel(cells, x, y, z) {
  let strongest = Infinity;
  let sources = 0;
  for (const [dx, dz] of SIDES) {
    const neighbor = cells.get(x + dx, y, z + dz);
    if (isFluid(neighbor)) {
      strongest = Math.min(strongest, getStrength(neighbor));
      sources += neighbor === SOURCE ? 1 : 0;
    }
  }
  const below = cells.get(x, y - 1, z);
  if (sources >= 2 && below !== OPEN && (!isFluid(below) || below === SOURCE)) return SOURCE;
  if (isFluid(cells.get(x, y + 1, z))) return FALLING;
  return strongest < THINNEST_LEVEL ? strongest + 1 : OPEN;
}

function isAtUnloadedEdge(cells, x, y, z) {
  return SIDES.some(([dx, dz]) => cells.get(x + dx, y, z + dz) === UNLOADED);
}

/** Updates one cell. `change` receives every cell that gets another level. */
export function updateCell(cells, x, y, z, change) {
  const old = cells.get(x, y, z);
  // Next to a chunk that is not loaded, its supply may only be out of sight
  if (!isFluid(old) || isAtUnloadedEdge(cells, x, y, z)) return;

  const level = old === SOURCE ? SOURCE : findLevel(cells, x, y, z);
  if (level !== old) change(x, y, z, level);
  if (level === OPEN) return;

  const below = cells.get(x, y - 1, z);
  if (below === OPEN) {
    change(x, y - 1, z, FALLING);
    return;
  }
  // Only a source spreads on top of its own fluid
  if (level !== SOURCE && isFluid(below)) return;
  const nextLevel = getStrength(level) + 1;
  if (nextLevel > THINNEST_LEVEL) return;
  const canFlowTo = ([dx, dz]) => {
    const neighbor = cells.get(x + dx, y, z + dz);
    return neighbor === OPEN || (neighbor !== FALLING && neighbor > nextLevel);
  };
  // The search is by far the slowest part, and most updates have nowhere to go
  if (!SIDES.some(canFlowTo)) return;
  // On closed ground there is nothing to search for
  const directions = cells.isFloorClosed(x, y - 1, z, DROP_SEARCH_STEPS + 1) ? ALL_SIDES : findDirections(cells, x, y, z);
  SIDES.forEach((side, index) => {
    if (directions & (1 << index) && canFlowTo(side)) {
      change(x + side[0], y, z + side[1], nextLevel);
    }
  });
}
