// Vanilla's corner heights, in ninths of a block. Cells are given by a function
// of the offset: the steps of a fluid cell, 0 for air and -1 for a solid block.

export const SOURCE_STEPS = 8;
/** A cell with the same fluid above it fills the whole block. */
export const FALLING_STEPS = 9;

const HIGH_CELL = 0.8 * 9;
const HIGH_CELL_WEIGHT = 10;

function getCorner(own, sideA, sideB, getDiagonal) {
  if (sideA >= FALLING_STEPS || sideB >= FALLING_STEPS) {
    return FALLING_STEPS;
  }
  const cells = [own, sideA, sideB];
  if (sideA > 0 || sideB > 0) {
    const diagonal = getDiagonal();
    if (diagonal >= FALLING_STEPS) {
      return FALLING_STEPS;
    }
    cells.push(diagonal);
  }
  let sum = 0;
  let weights = 0;
  for (const cell of cells.filter((steps) => steps >= 0)) {
    const weight = cell >= HIGH_CELL ? HIGH_CELL_WEIGHT : 1;
    sum += cell * weight;
    weights += weight;
  }
  return Math.round(sum / weights);
}

/** The corners NW, NE, SE and SW of the cell at offset 0, 0. */
export function getCornerSteps(getCell) {
  const own = getCell(0, 0);
  if (own >= FALLING_STEPS) {
    return Array(4).fill(FALLING_STEPS);
  }
  const [north, east, south, west] = [getCell(0, -1), getCell(1, 0), getCell(0, 1), getCell(-1, 0)];
  return [
    getCorner(own, north, west, () => getCell(-1, -1)),
    getCorner(own, north, east, () => getCell(1, -1)),
    getCorner(own, south, east, () => getCell(1, 1)),
    getCorner(own, south, west, () => getCell(-1, 1)),
  ];
}
