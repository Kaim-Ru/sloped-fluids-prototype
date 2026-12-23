// Chooses the block state for a level and four corner heights. A "look" is the number of a
// pair of shape and level, a "placement" is "look * 4 + turn".
import { BlockPermutation } from "@minecraft/server";
import { COVERED, SOURCE_STEPS, getCorner } from "./heights.js";
import { SHAPES } from "./shapes.js";

export const FLUID = "shear:fluid";
const TURNS = 4;
const VALUES_PER_STATE = 16;
const FALLING = 8;
const LEVELS = 9;
const CORNER_VALUES = COVERED + 1;

/** Placements by level and corners, plus 1 so that 0 means that there is none. */
const placements = new Int16Array(LEVELS * CORNER_VALUES ** 4);
const toIndex = (level, nw, ne, se, sw) => (((level * CORNER_VALUES + nw) * CORNER_VALUES + ne) * CORNER_VALUES + se) * CORNER_VALUES + sw;
const levelOfLook = [];
for (const [corners, levels, firstLook] of SHAPES) {
  levels.forEach((level, index) => {
    levelOfLook[firstLook + index] = level;
  });
  for (let turn = TURNS - 1; turn >= 0; turn--) {
    const turned = corners.map((_, index) => corners[(index + turn) % TURNS]);
    levels.forEach((level, index) => {
      placements[toIndex(level, ...turned)] = (firstLook + index) * TURNS + turn + 1;
    });
  }
}

/**
 * `shapes.js` has all corners that occur as long as neighbours differ by one step at most.
 * Only a block that somebody changes while a wave is worked out can break that. The cell
 * is then flat until the next wave, which follows from that change.
 */
export function findPlacement(level, [nw, ne, se, sw]) {
  const flat = SOURCE_STEPS - (level % FALLING);
  return (placements[toIndex(level, nw, ne, se, sw)] || placements[toIndex(level, flat, flat, flat, flat)]) - 1;
}

// Cells of -1 to 9 steps
const CELL_VALUES = 11;
/** The corner between a cell and three others, plus 1, for every combination that has occurred. */
const corners = new Int8Array(CELL_VALUES ** 4);

function lookUpCorner(own, sideA, sideB, diagonal) {
  const index = ((own * CELL_VALUES + sideA + 1) * CELL_VALUES + sideB + 1) * CELL_VALUES + diagonal + 1;
  const known = corners[index];
  if (known !== 0) return known - 1;
  const corner = getCorner(own, sideA, sideB, () => diagonal);
  corners[index] = corner + 1;
  return corner;
}

/** The same as `findPlacement(level, getCornerSteps(...))` for a cell of a grid. */
export function findCellPlacement(grid, id, level) {
  const own = grid.getSteps(id);
  if (own > FALLING) return placements[toIndex(level, COVERED, COVERED, COVERED, COVERED)] - 1;
  const [northId, southId] = [grid.north(id), grid.south(id)];
  const north = grid.getSteps(northId);
  const east = grid.getSteps(grid.east(id));
  const south = grid.getSteps(southId);
  const west = grid.getSteps(grid.west(id));
  const nw = lookUpCorner(own, north, west, grid.getSteps(grid.west(northId)));
  const ne = lookUpCorner(own, north, east, grid.getSteps(grid.east(northId)));
  const se = lookUpCorner(own, south, east, grid.getSteps(grid.east(southId)));
  const sw = lookUpCorner(own, south, west, grid.getSteps(grid.west(southId)));
  const placement = placements[toIndex(level, nw, ne, se, sw)];
  return placement !== 0 ? placement - 1 : findPlacement(level, [nw, ne, se, sw]);
}

const permutations = [];

export function getPermutation(placement) {
  let permutation = permutations[placement];
  if (!permutation) {
    const look = Math.floor(placement / TURNS);
    permutation = BlockPermutation.resolve(FLUID, {
      "shear:look_high": Math.floor(look / VALUES_PER_STATE ** 2),
      "shear:look_middle": Math.floor(look / VALUES_PER_STATE) % VALUES_PER_STATE,
      "shear:look_low": look % VALUES_PER_STATE,
      "shear:turn": placement % TURNS,
    });
    permutations[placement] = permutation;
  }
  return permutation;
}

export function readPlacement(permutation) {
  const high = permutation.getState("shear:look_high") * VALUES_PER_STATE + permutation.getState("shear:look_middle");
  const look = high * VALUES_PER_STATE + permutation.getState("shear:look_low");
  return look * TURNS + permutation.getState("shear:turn");
}

/**
 * The level a block is shown with. While it flows, the real one may be lower, see `shaping.js`.
 * A number that is not in use can only come from a command; it counts as a source.
 */
export const getLevel = (placement) => levelOfLook[Math.floor(placement / TURNS)] ?? 0;
export const readLevel = (permutation) => getLevel(readPlacement(permutation));
