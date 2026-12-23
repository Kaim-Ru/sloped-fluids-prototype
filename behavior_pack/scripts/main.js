// "/shear:demo" builds three pools of real water and, once it has stopped flowing,
// copies each one next to it with the sheared block.
import { BlockPermutation, BlockVolume, CommandPermissionLevel, CustomCommandStatus, UnloadedChunksError, system, world } from "@minecraft/server";
import { FALLING_STEPS, SOURCE_STEPS, getCornerSteps } from "./heights.js";
import { SHAPES } from "./shapes.js";

const FLUID = "shear:fluid";
const FLOOR = "minecraft:smooth_stone";
const WALL = "minecraft:quartz_block";
const SIZE = 17;
const HEIGHT = 6;
const GAP = 3;
const FLOW_TICKS = 200;
const VALUES_PER_STATE = 16;

const stepHeight = (z) => Math.max(3 - Math.floor(z / 3), 0);

/** What stands on the floor of each pool: walls [x, z, height] and sources [x, y, z]. */
const POOLS = [
  { walls: [], sources: [[8, 1, 8]] },
  {
    walls: [[4, 4, 2], [5, 4, 2], [6, 4, 2], [6, 5, 2], [10, 7, 2], [10, 8, 2], [10, 9, 2], [11, 12, 2], [3, 11, 2], [4, 12, 2]],
    sources: [[3, 1, 6], [8, 1, 12], [13, 1, 5]],
  },
  // Steps of three blocks each, falling to the south
  {
    walls: Array.from({ length: SIZE * 9 }, (_, index) => [index % SIZE, Math.floor(index / SIZE), stepHeight(Math.floor(index / SIZE))]),
    sources: [[5, 4, 1], [11, 4, 1]],
    getRimHeight: (z) => stepHeight(z) + 1,
  },
];

const turnCorners = (corners, turns) => corners.map((_, index) => corners[(index + turns) % 4]);

const PLACEMENTS = new Map();
SHAPES.forEach((corners, shape) => {
  for (const turn of [3, 2, 1, 0]) {
    PLACEMENTS.set(turnCorners(corners, turn).join(), { shape, turn });
  }
});

function findNearestPlacement(corners) {
  let nearest;
  let smallestError = Infinity;
  for (const [key, placement] of PLACEMENTS) {
    const error = Math.max(...key.split(",").map((steps, index) => Math.abs(steps - corners[index])));
    if (error < smallestError) {
      [nearest, smallestError] = [placement, error];
    }
  }
  return nearest;
}

function toPermutation({ shape, turn }) {
  return BlockPermutation.resolve(FLUID, {
    "shear:shape_high": Math.floor(shape / VALUES_PER_STATE),
    "shear:shape_low": shape % VALUES_PER_STATE,
    "shear:turn": turn,
  });
}

const isWater = (block) => block.typeId === "minecraft:water" || block.typeId === "minecraft:flowing_water";

function readSteps(dimension, location) {
  const block = dimension.getBlock(location);
  if (!isWater(block)) {
    return block.isAir ? 0 : -1;
  }
  if (isWater(block.above())) {
    return FALLING_STEPS;
  }
  const depth = block.permutation.getState("liquid_depth");
  // 8 and more is falling water, which is as high as a source
  return depth >= SOURCE_STEPS ? SOURCE_STEPS : SOURCE_STEPS - depth;
}

const add = (a, x, y, z) => ({ x: a.x + x, y: a.y + y, z: a.z + z });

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

function copyWater(dimension, from, to, missing) {
  let copied = 0;
  for (let y = 1; y < HEIGHT; y++) {
    for (let x = 0; x < SIZE; x++) {
      for (let z = 0; z < SIZE; z++) {
        const location = add(from, x, y, z);
        if (!isWater(dimension.getBlock(location))) {
          continue;
        }
        const corners = getCornerSteps((dx, dz) => readSteps(dimension, add(location, dx, 0, dz)));
        const placement = PLACEMENTS.get(corners.join());
        if (!placement) {
          missing.set(corners.join(), corners);
        }
        dimension.getBlock(add(to, x, y, z)).setPermutation(toPermutation(placement ?? findNearestPlacement(corners)));
        copied++;
      }
    }
  }
  return copied;
}

function findProblem(dimension, area) {
  try {
    if (dimension.containsBlock(area, { excludeTypes: ["minecraft:air"] }, false)) {
      return "周りに何もない場所が要ります(東西40、南北62、高さ7)。平らな広い場所で試してください。";
    }
  } catch (error) {
    if (!(error instanceof UnloadedChunksError)) {
      throw error;
    }
    return "周りのチャンクがまだ読み込まれていません。少し待ってからもう一度試してください。";
  }
}

function buildDemo(dimension, start) {
  const end = add(start, SIZE * 2 + GAP, HEIGHT, (SIZE + GAP) * POOLS.length);
  // One block of room around it keeps the water away from other things
  const area = new BlockVolume(add(start, -1, 0, -1), end);
  const problem = findProblem(dimension, area);
  if (problem) {
    world.sendMessage(`§c[shear] ${problem}`);
    return;
  }
  const pools = POOLS.map((pool, index) => {
    const real = add(start, 0, 0, index * (SIZE + GAP));
    return { pool, real, copy: add(real, SIZE + GAP, 0, 0) };
  });
  for (const { pool, real, copy } of pools) {
    buildPool(dimension, real, pool);
    buildPool(dimension, copy, pool);
    for (const [x, y, z] of pool.sources) {
      dimension.setBlockType(add(real, x, y, z), "minecraft:flowing_water");
    }
  }
  world.sendMessage("[shear] 西側に本物の水を流しました。約10秒後に、東側へ試作ブロックで写します。");
  system.runTimeout(() => {
    const missing = new Map();
    const counts = pools.map(({ real, copy }) => copyWater(dimension, real, copy, missing));
    world.sendMessage(`[shear] 完了: ${counts.join(" + ")} マス。用意のない形: ${missing.size} 種類(近い形で代用)`);
    if (missing.size > 0) {
      console.warn(`SHEAR_MISSING ${JSON.stringify([...missing.values()])}`);
    }
    console.warn(`SHEAR_DONE ${counts.join(" ")}`);
  }, FLOW_TICKS);
}

function floor({ x, y, z }) {
  return { x: Math.floor(x), y: Math.floor(y), z: Math.floor(z) };
}

system.beforeEvents.startup.subscribe(({ customCommandRegistry }) => {
  customCommandRegistry.registerCommand(
    { name: "shear:demo", description: "Compares real water with the sheared block", permissionLevel: CommandPermissionLevel.Any, cheatsRequired: false },
    ({ sourceEntity: player }) => {
      if (!player) {
        return { status: CustomCommandStatus.Failure, message: "Run this as a player" };
      }
      // The player ends up in the gap between the two rows, so every side is as near as possible
      const start = add(floor(player.location), -SIZE - Math.floor(GAP / 2), 0, -Math.floor(((SIZE + GAP) * POOLS.length) / 2));
      system.run(() => buildDemo(player.dimension, start));
      return { status: CustomCommandStatus.Success };
    },
  );
});

// For the server console: /scriptevent shear:demo <x> <y> <z>
system.afterEvents.scriptEventReceive.subscribe(({ id, message }) => {
  if (id === "shear:demo") {
    const [x, y, z] = message.split(" ").map(Number);
    buildDemo(world.getDimension("overworld"), { x, y, z });
  }
});
