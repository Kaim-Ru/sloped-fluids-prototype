// "/shear:demo" lets real water and the sheared fluid flow through the same pools,
// side by side, and counts the cells that came out differently.
import { CommandPermissionLevel, CustomCommandStatus, system, world } from "@minecraft/server";
import { FALLING_STEPS, SOURCE_STEPS, getCornerSteps } from "./heights.js";
import { FALLING } from "./grid.js";
import { FLUID, HEIGHT, SIZE, add, buildPools, findStart, isWater, pourSources } from "./pools.js";
import { findPlacement, readPlacement } from "./surface.js";

const FLOW_TICKS = 200;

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

function buildDemo(dimension, start) {
  const pools = buildPools(dimension, start);
  if (!pools) return;
  pourSources(dimension, pools);
  world.sendMessage("[shear] Real water is flowing on the west side, the custom fluid on the east. Comparing in about 10 seconds.");
  system.runTimeout(() => {
    const results = pools.map(({ real, copy }) => comparePools(dimension, real, copy));
    world.sendMessage(`[shear] Blocks that differ from real water: ${results.map(({ different, water }) => `${different}/${water}`).join(", ")}`);
    console.warn(`SHEAR_DONE ${JSON.stringify(results)}`);
  }, FLOW_TICKS);
}

system.beforeEvents.startup.subscribe(({ customCommandRegistry }) => {
  customCommandRegistry.registerCommand(
    { name: "shear:demo", description: "Compares real water with the sheared block", permissionLevel: CommandPermissionLevel.Any, cheatsRequired: false },
    ({ sourceEntity: player }) => {
      if (!player) {
        return { status: CustomCommandStatus.Failure, message: "Run this as a player" };
      }
      system.run(() => buildDemo(player.dimension, findStart(player)));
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
