// Finds out whether a point is in a fluid.
import { system } from "@minecraft/server";
import { fluids } from "./fluids.js";
import { getHeight, readSurface } from "./surface.js";

const MOST_CELLS_ABOVE = 2;
/** Cells are read again after this time. Fluid moves on every 5 ticks. */
const TRUSTED_TICKS = 4;

export function getBlock(dimension, location) {
  try {
    return dimension.getBlock(location);
  } catch {
    // Above or below the world
    return undefined;
  }
}

function readCell(block) {
  const settings = fluids.get(block?.typeId);
  if (!settings) return null;
  const { heights, flow } = readSurface(block.permutation);
  return { settings, heights, flow: { x: flow.x * settings.push, z: flow.z * settings.push } };
}

/** What is known about cells, by dimension and position: the fluid and its surface, or `null`. */
let cells = new Map();
let forgottenAt = 0;

function getCell(dimension, x, y, z) {
  if (system.currentTick - forgottenAt >= TRUSTED_TICKS) {
    cells = new Map();
    forgottenAt = system.currentTick;
  }
  let known = cells.get(dimension.id);
  if (!known) cells.set(dimension.id, (known = new Map()));
  const key = `${x},${y},${z}`;
  let cell = known.get(key);
  if (cell === undefined) {
    cell = readCell(getBlock(dimension, { x, y, z }));
    known.set(key, cell);
  }
  return cell;
}

/** The fluid at a point: its settings, how far below its surface the point is, and its current. */
export function findFluid(dimension, { x, y, z }) {
  const [blockX, blockY, blockZ] = [Math.floor(x), Math.floor(y), Math.floor(z)];
  const cell = getCell(dimension, blockX, blockY, blockZ);
  if (!cell) return undefined;
  let [top, topY] = [cell, blockY];
  while (topY < blockY + MOST_CELLS_ABOVE) {
    const above = getCell(dimension, blockX, topY + 1, blockZ);
    if (above?.settings !== cell.settings) break;
    [top, topY] = [above, topY + 1];
  }
  const depth = topY + getHeight(top, x - blockX, z - blockZ) - y;
  return depth > 0 ? { settings: cell.settings, depth, flow: cell.flow } : undefined;
}
