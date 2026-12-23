// Vanilla's corner heights, in ninths of a block. Cells are given by a function
// of the offset: the steps of a fluid cell, 0 for air and -1 for a solid block.

export const SOURCE_STEPS = 8;
/** A cell with the same fluid above it fills the whole block. */
export const FALLING_STEPS = 9;
/**
 * How high a corner is shown, in pixels: at most 0.25 pixels from its ninths of a block. The game seems to
 * round positions to as much as 1/8 pixel. Two blocks reach the same corner with a tiny
 * difference, so away from such a step they could be rounded apart, which leaves a gap.
 */
export const toSteadyPixels = (step) => 0.25 + 1.75 * Math.min(step, FALLING_STEPS);
/** In place of the corners of such a cell: just as high, but its top is out of sight. */
export const COVERED = 10;

const HIGH_CELL = 0.8 * 9;
const HIGH_CELL_WEIGHT = 10;

function getWeight(steps) {
  if (steps < 0) return 0;
  return steps >= HIGH_CELL ? HIGH_CELL_WEIGHT : 1;
}

export function getCorner(own, sideA, sideB, getDiagonal) {
  if (sideA >= FALLING_STEPS || sideB >= FALLING_STEPS) {
    return FALLING_STEPS;
  }
  // Without fluid on either side the diagonal cell does not touch this one
  const diagonal = sideA > 0 || sideB > 0 ? getDiagonal() : -1;
  if (diagonal >= FALLING_STEPS) {
    return FALLING_STEPS;
  }
  const weights = getWeight(own) + getWeight(sideA) + getWeight(sideB) + getWeight(diagonal);
  const sum = own * getWeight(own) + sideA * getWeight(sideA) + sideB * getWeight(sideB) + diagonal * getWeight(diagonal);
  return Math.round(sum / weights);
}

/** The corners NW, NE, SE and SW of the cell at offset 0, 0. */
export function getCornerSteps(getCell) {
  const own = getCell(0, 0);
  if (own >= FALLING_STEPS) {
    return Array(4).fill(COVERED);
  }
  const [north, east, south, west] = [getCell(0, -1), getCell(1, 0), getCell(0, 1), getCell(-1, 0)];
  return [
    getCorner(own, north, west, () => getCell(-1, -1)),
    getCorner(own, north, east, () => getCell(1, -1)),
    getCorner(own, south, east, () => getCell(1, 1)),
    getCorner(own, south, west, () => getCell(-1, 1)),
  ];
}
