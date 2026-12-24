// Three pools for real water and the same three for the sheared fluid, side by side.
import { BlockVolume, UnloadedChunksError, world } from "@minecraft/server";

/** The one that copies water. */
export const FLUID = "shear:fluid";
const AIR = "minecraft:air";
export const WATER = ["minecraft:water", "minecraft:flowing_water"];
const FLOOR = "minecraft:smooth_stone";
const WALL = "minecraft:quartz_block";
export const SIZE = 17;
export const HEIGHT = 6;
const GAP = 3;
/**
 * From the water to the fluid. How long a stream takes to run dry depends on where the borders
 * of the chunks are, so both have to stand at the same place within theirs.
 */
const COPY_DISTANCE = 32;

const stepHeight = (z) => Math.max(3 - Math.floor(z / 3), 0);

/** What stands on the floor of each pool: walls [x, z, height] and sources [x, y, z]. */
const POOLS = [
  { name: "Flat", walls: [], sources: [[8, 1, 8]] },
  {
    name: "Walls",
    walls: [[4, 4, 2], [5, 4, 2], [6, 4, 2], [6, 5, 2], [10, 7, 2], [10, 8, 2], [10, 9, 2], [11, 12, 2], [3, 11, 2], [4, 12, 2]],
    sources: [[3, 1, 6], [8, 1, 12], [13, 1, 5]],
  },
  // Steps of three blocks each, falling to the south
  {
    name: "Steps",
    walls: Array.from({ length: SIZE * 9 }, (_, index) => [index % SIZE, Math.floor(index / SIZE), stepHeight(Math.floor(index / SIZE))]),
    sources: [[5, 4, 1], [11, 4, 1]],
    getRimHeight: (z) => stepHeight(z) + 1,
  },
];

export const isWater = (block) => WATER.includes(block.typeId);

export const add = (a, x, y, z) => ({ x: a.x + x, y: a.y + y, z: a.z + z });

function buildPool(dimension, corner, { walls, getRimHeight = () => 1 }) {
  dimension.fillBlocks(new BlockVolume(corner, add(corner, SIZE - 1, 0, SIZE - 1)), FLOOR);
  // Without a rim the water would run off the floor instead of spreading
  const rim = Array.from({ length: SIZE }, (_, i) => [[i, 0], [i, SIZE - 1], [0, i], [SIZE - 1, i]])
    .flat()
    .map(([x, z]) => [x, z, getRimHeight(z)]);
  for (const [x, z, height] of [...walls, ...rim].filter(([, , height]) => height > 0)) {
    dimension.fillBlocks(new BlockVolume(add(corner, x, 1, z), add(corner, x, height, z)), WALL);
  }
}

/** Why nothing can be built in an area, if so. */
export function findProblem(dimension, area) {
  try {
    if (dimension.containsBlock(area, { excludeTypes: ["minecraft:air"] }, false)) {
      const { x, y, z } = area.getSpan();
      return `This needs an empty area: ${x} blocks east-west, ${z} north-south, ${y} high. Try a wide, flat place.`;
    }
  } catch (error) {
    if (!(error instanceof UnloadedChunksError)) {
      throw error;
    }
    return "The chunks around here are not loaded yet. Wait a moment and try again.";
  }
}

/** Builds the empty pools, or tells why that is not possible. */
export function buildPools(dimension, start) {
  // One block of room around it keeps the water away from other things
  const area = new BlockVolume(add(start, -1, 0, -1), add(start, COPY_DISTANCE + SIZE, HEIGHT, (SIZE + GAP) * POOLS.length));
  const problem = findProblem(dimension, area);
  if (problem) {
    world.sendMessage(`§c[shear] ${problem}`);
    return undefined;
  }
  return POOLS.map((pool, index) => {
    const real = add(start, 0, 0, index * (SIZE + GAP));
    const copy = add(real, COPY_DISTANCE, 0, 0);
    buildPool(dimension, real, pool);
    buildPool(dimension, copy, pool);
    return { pool, real, copy };
  });
}

function setSources(dimension, pools, water, fluid) {
  for (const { pool, real, copy } of pools) {
    for (const [x, y, z] of pool.sources) {
      dimension.setBlockType(add(real, x, y, z), water);
      dimension.setBlockType(add(copy, x, y, z), fluid);
    }
  }
}

export const pourSources = (dimension, pools) => setSources(dimension, pools, "minecraft:flowing_water", FLUID);
export const takeSources = (dimension, pools) => setSources(dimension, pools, AIR, AIR);

/** Everything inside a pool, at `corner`. */
export const getInside = (corner) => new BlockVolume(add(corner, 0, 1, 0), add(corner, SIZE - 1, HEIGHT - 1, SIZE - 1));

/** Takes away what was built here, but nothing that somebody has added. */
export function removePools(dimension, pools) {
  for (const corner of pools.flatMap(({ real, copy }) => [real, copy])) {
    const area = new BlockVolume(corner, add(corner, SIZE - 1, HEIGHT - 1, SIZE - 1));
    dimension.fillBlocks(area, AIR, { blockFilter: { includeTypes: [FLOOR, WALL, FLUID, ...WATER] } });
  }
}

/** The player ends up in the gap between the two rows, so every side is as near as possible. */
export function findStart({ location }) {
  const middle = { x: Math.floor(location.x), y: Math.floor(location.y), z: Math.floor(location.z) };
  return add(middle, -Math.floor((COPY_DISTANCE + SIZE) / 2), 0, -Math.floor(((SIZE + GAP) * POOLS.length) / 2));
}
