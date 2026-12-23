// "/shear:demo" lets real water and the sheared fluid flow through the same pools,
// side by side, and counts the cells that came out differently.
import { BlockVolume, CommandPermissionLevel, CustomCommandStatus, UnloadedChunksError, system, world } from "@minecraft/server";
import { FALLING_STEPS, SOURCE_STEPS, getCornerSteps } from "./heights.js";
import { FALLING } from "./cells.js";
import { FLUID, findPlacement, readPlacement } from "./surface.js";

const FLOOR = "minecraft:smooth_stone";
const WALL = "minecraft:quartz_block";
const SIZE = 17;
const HEIGHT = 6;
const GAP = 3;
const FLOW_TICKS = 200;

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

const isWater = (block) => block.typeId === "minecraft:water" || block.typeId === "minecraft:flowing_water";

function readWaterSteps(dimension, location) {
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

/** The placement real water would have at a location, or undefined where there is none. */
function readWaterPlacement(dimension, location) {
  if (isWater(dimension.getBlock(location))) {
    const steps = readWaterSteps(dimension, location);
    const level = steps === FALLING_STEPS ? FALLING : SOURCE_STEPS - steps;
    return findPlacement(level, getCornerSteps((dx, dz) => readWaterSteps(dimension, add(location, dx, 0, dz))));
  }
}

function readFluidPlacement(dimension, location) {
  const block = dimension.getBlock(location);
  if (block.typeId === FLUID) {
    return readPlacement(block.permutation);
  }
}

function comparePools(dimension, real, copy) {
  const result = { water: 0, different: 0 };
  for (let y = 1; y < HEIGHT; y++) {
    for (let x = 0; x < SIZE; x++) {
      for (let z = 0; z < SIZE; z++) {
        const expected = readWaterPlacement(dimension, add(real, x, y, z));
        result.water += expected === undefined ? 0 : 1;
        if (expected !== readFluidPlacement(dimension, add(copy, x, y, z))) {
          result.different++;
        }
      }
    }
  }
  return result;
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
      dimension.setBlockType(add(copy, x, y, z), FLUID);
    }
  }
  world.sendMessage("[shear] 西側に本物の水、東側に試作の液体を流しました。約10秒後に比べます。");
  system.runTimeout(() => {
    const results = pools.map(({ real, copy }) => comparePools(dimension, real, copy));
    world.sendMessage(`[shear] 本物と違うマス: ${results.map(({ different, water }) => `${different}/${water}`).join("、")}`);
    console.warn(`SHEAR_DONE ${JSON.stringify(results)}`);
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
