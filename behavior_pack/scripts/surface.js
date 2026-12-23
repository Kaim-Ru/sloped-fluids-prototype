// Chooses the block state for a level and four corner heights. A "look" is the number of a
// pair of shape and level, a "placement" is "look * 4 + turn".
import { BlockPermutation } from "@minecraft/server";
import { SOURCE_STEPS } from "./heights.js";
import { SHAPES } from "./shapes.js";

export const FLUID = "shear:fluid";
const TURNS = 4;
const VALUES_PER_STATE = 16;
const FALLING = 8;

const toKey = (level, corners) => corners.reduce((key, corner) => key * 16 + corner, level);
const turnCorners = (corners, turns) => corners.map((_, index) => corners[(index + turns) % TURNS]);

const placements = new Map();
const levelOfLook = [];
for (const [corners, levels, firstLook] of SHAPES) {
  levels.forEach((level, index) => {
    levelOfLook[firstLook + index] = level;
  });
  for (let turn = TURNS - 1; turn >= 0; turn--) {
    const turned = turnCorners(corners, turn);
    levels.forEach((level, index) => {
      placements.set(toKey(level, turned), (firstLook + index) * TURNS + turn);
    });
  }
}

/**
 * `shapes.js` has all corners that occur as long as neighbours differ by one step at most.
 * Only a block that somebody changes while a wave is worked out can break that. The cell
 * is then flat until the next wave, which follows from that change.
 */
export function findPlacement(level, corners) {
  return placements.get(toKey(level, corners)) ?? placements.get(toKey(level, Array(4).fill(SOURCE_STEPS - (level % FALLING))));
}

const permutations = new Map();

export function getPermutation(placement) {
  let permutation = permutations.get(placement);
  if (!permutation) {
    const look = Math.floor(placement / TURNS);
    permutation = BlockPermutation.resolve(FLUID, {
      "shear:look_high": Math.floor(look / VALUES_PER_STATE ** 2),
      "shear:look_middle": Math.floor(look / VALUES_PER_STATE) % VALUES_PER_STATE,
      "shear:look_low": look % VALUES_PER_STATE,
      "shear:turn": placement % TURNS,
    });
    permutations.set(placement, permutation);
  }
  return permutation;
}

function readLook(permutation) {
  const high = permutation.getState("shear:look_high") * VALUES_PER_STATE + permutation.getState("shear:look_middle");
  return high * VALUES_PER_STATE + permutation.getState("shear:look_low");
}

export const readPlacement = (permutation) => readLook(permutation) * TURNS + permutation.getState("shear:turn");
/**
 * The level a block is shown with. While it flows, the real one may be lower, see `Cells`.
 * A number that is not in use can only come from a command; it counts as a source.
 */
export const readLevel = (permutation) => levelOfLook[readLook(permutation)] ?? 0;
