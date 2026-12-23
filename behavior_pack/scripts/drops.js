// How far it is from a cell to the nearest place where the fluid can fall. Many cells near
// each other ask this while it spreads, so the answers of a whole area are found at once and
// kept until something changes there.
import { OPEN, SOURCE } from "./grid.js";

/** Vanilla looks this many steps past the neighbour. */
const SEARCH_STEPS = 4;
/** Stands for every larger distance. */
export const FAR = SEARCH_STEPS + 1;
/** How far an area reaches. All cells that are `SEARCH_STEPS` from its edge get an answer. */
const AREA_STEPS = 10;
/** Leaves room for the distance below the number of the area. */
const STAMP = 16;

/** The search gets through everything but blocks and sources. */
export const isPassable = (cell) => cell > SOURCE || cell === OPEN;
/** Whether fluid falls into a cell. */
export const isDrop = (cell) => cell >= SOURCE || cell === OPEN;

let areas = 0;

/** The steps from a cell that the search gets through, 0 where it is a drop itself. */
export function getDropDistance(grid, id) {
  const known = grid.dropDistance[id];
  if (known !== 0) return known - 1;
  if (skipClosedFloor(grid, id)) return FAR;
  findDistances(grid, id);
  return grid.dropDistance[id] - 1;
}

/**
 * On closed ground there is nothing to search for. When the floor of the 4x4 square of a cell
 * and of the eight around it has no gap, this holds for the whole square.
 */
function skipClosedFloor(grid, id) {
  const corner = id & ~51;
  let row = grid.north(grid.below(corner));
  for (let dz = 0; dz < 3; dz++) {
    let tile = row;
    if (!grid.isTileClosed(grid.west(tile))) return false;
    for (let dx = 0; dx < 2; dx++) {
      if (!grid.isTileClosed(tile)) return false;
      tile = (tile & 12) !== 12 ? tile + 4 : grid.east(tile | 3);
    }
    row = dz === 0 ? grid.south(row) : (row & 192) !== 192 ? row + 64 : grid.south(row | 48);
  }
  for (let z = 0; z < 64; z += 16) grid.dropDistance.fill(FAR + 1, corner + z, corner + z + 4);
  return true;
}

/** Collects the cells around one, in the order of their distance. Returns where every distance starts. */
function collectArea(grid, id, cells) {
  areas++;
  const stamp = areas * STAMP;
  const starts = [0];
  const collect = (cell) => {
    if (grid.visit[cell] >= stamp) return;
    grid.visit[cell] = stamp;
    if (isPassable(grid.get(cell))) cells.push(cell);
  };
  grid.visit[id] = stamp;
  cells.push(id);
  for (let distance = 0; distance < AREA_STEPS && starts[distance] < cells.length; distance++) {
    const end = cells.length;
    starts.push(end);
    for (let index = starts[distance]; index < end; index++) {
      const cell = cells[index];
      collect(grid.north(cell));
      collect(grid.east(cell));
      collect(grid.south(cell));
      collect(grid.west(cell));
    }
  }
  return starts;
}

function findDistances(grid, id) {
  const cells = [];
  const starts = collectArea(grid, id, cells);
  const end = starts[AREA_STEPS - SEARCH_STEPS + 1] ?? cells.length;

  let ring = cells.filter((cell) => isDrop(grid.get(grid.below(cell))));
  const { visit, dropDistance } = grid;
  const stamp = areas * STAMP;
  for (const cell of ring) visit[cell] = stamp + 1;
  for (let distance = 1; distance <= SEARCH_STEPS && ring.length > 0; distance++) {
    const next = [];
    const reach = (cell) => {
      if (visit[cell] !== stamp || !isPassable(grid.get(cell))) return;
      visit[cell] = stamp + distance + 1;
      next.push(cell);
    };
    for (const cell of ring) {
      reach(grid.north(cell));
      reach(grid.east(cell));
      reach(grid.south(cell));
      reach(grid.west(cell));
    }
    ring = next;
  }
  for (let index = 0; index < end; index++) {
    const found = visit[cells[index]] - stamp;
    dropDistance[cells[index]] = (found === 0 ? FAR : found - 1) + 1;
  }
}

/** Forgets the answers that a cell has a part in. */
export function forgetDistances(grid, id) {
  let row = id;
  for (let count = 0; count < SEARCH_STEPS; count++) row = grid.north(row);
  for (let dz = -SEARCH_STEPS; dz <= SEARCH_STEPS; dz++) {
    let [west, east] = [row, row];
    grid.dropDistance[row] = 0;
    for (let count = Math.abs(dz); count < SEARCH_STEPS; count++) {
      west = grid.west(west);
      east = grid.east(east);
      grid.dropDistance[west] = 0;
      grid.dropDistance[east] = 0;
    }
    row = grid.south(row);
  }
}
