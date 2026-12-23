// How one cell flows. The rules follow Custom Fluid by FonnyFofo, which compared them
// with vanilla water (MIT, see LICENSE-custom-fluid.txt).
import { FAR, getDropDistance, isPassable } from "./drops.js";
import { FALLING, OPEN, SOURCE, UNLOADED, toFallingLevel } from "./grid.js";

const THINNEST_LEVEL = 7;
/** The order in which vanilla looks at the sides. The index is the bit in a set of directions. */
const SIDES = ["west", "east", "north", "south"];
const ALL_SIDES = 0b1111;
/** How far vanilla looks for a drop. Thin fluid looks one step less far with every level. */
const getReach = (level) => (level >= 5 && level < FALLING ? FALLING - level : FAR - 1);

const isFluid = (cell) => cell >= SOURCE;
/** A falling cell feeds its neighbours like a source. */
const getStrength = (cell) => (cell >= FALLING ? SOURCE : cell);

/** The directions that start a shortest way to a drop, or all of them without a drop nearby. */
function findDirections(grid, sides, cells, reach) {
  let nearest = FAR;
  let directions = ALL_SIDES;
  for (let side = 0; side < 4; side++) {
    if (!isPassable(cells[side])) continue;
    const distance = getDropDistance(grid, sides[side]);
    if (distance > reach) continue;
    if (distance < nearest) {
      nearest = distance;
      directions = 1 << side;
    } else if (distance === nearest) {
      // Ways of equal length keep all their directions
      directions |= 1 << side;
    }
  }
  return directions;
}

/** What the cell should be from what surrounds it, or OPEN when nothing feeds it any more. */
function findLevel(cells, below, above) {
  let strongest = Infinity;
  let sources = 0;
  for (const cell of cells) {
    if (isFluid(cell)) {
      strongest = Math.min(strongest, getStrength(cell));
      if (cell === SOURCE) sources++;
    }
  }
  if (sources >= 2 && below !== OPEN && (!isFluid(below) || below === SOURCE)) return SOURCE;
  if (isFluid(above)) return toFallingLevel(above);
  return strongest < THINNEST_LEVEL ? strongest + 1 : OPEN;
}

/**
 * Updates one cell. `change` receives every cell that gets another level. Returns false when
 * the cell has to wait for a chunk: next to one that is not loaded, its supply may only be
 * out of sight.
 */
export function updateCell(grid, id, change) {
  const old = grid.get(id);
  if (!isFluid(old)) return old !== UNLOADED;
  const sides = SIDES.map((side) => grid[side](id));
  const cells = [grid.get(sides[0]), grid.get(sides[1]), grid.get(sides[2]), grid.get(sides[3])];
  if (cells.includes(UNLOADED)) return false;

  const belowId = grid.below(id);
  const below = grid.get(belowId);
  const level = old === SOURCE ? SOURCE : findLevel(cells, below, grid.get(grid.above(id)));
  if (level !== old) change(id, level);

  // As in vanilla, even a cell that has just run dry still pours a last bit into the one below
  if (below === OPEN) {
    change(belowId, toFallingLevel(level));
    return true;
  }
  if (level === OPEN) return true;
  // Only a source spreads on top of its own fluid
  if (level !== SOURCE && isFluid(below)) return true;
  const nextLevel = getStrength(level) + 1;
  if (nextLevel > THINNEST_LEVEL) return true;
  let wanted = 0;
  for (let side = 0; side < 4; side++) {
    if (cells[side] === OPEN) wanted |= 1 << side;
  }
  // Most updates have nowhere to go
  if (wanted === 0) return true;
  const directions = findDirections(grid, sides, cells, getReach(level));
  for (let side = 0; side < 4; side++) {
    if ((wanted & directions & (1 << side)) !== 0) change(sides[side], nextLevel);
  }
  return true;
}
