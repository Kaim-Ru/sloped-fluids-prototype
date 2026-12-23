// "/shear:clear" puts the translucent samples beside real water of the same shape, and
// "/shear:share" those whose shapes share their models beside one where they do not.
import { BlockPermutation, BlockVolume, CommandPermissionLevel, CustomCommandStatus, UnloadedChunksError, system, world } from "@minecraft/server";
import { getCornerSteps } from "./heights.js";
import { CELLS, GLASS, RADIUS, SAMPLES, SHARE_SAMPLES, getSteps, isAboveWater } from "./clear-scene.js";
import { CLEAR_SHAPES } from "./clear-shapes.js";

const DISTANCE = RADIUS * 2 + 2;
const COLUMNS = 3;
const WATER = { label: "Real water" };
/** What stands in the places, from the west to the east and then to the south. */
const SETS = [
  { name: "clear", description: "Puts the translucent samples beside real water", places: [WATER, ...SAMPLES] },
  { name: "share", description: "Puts the samples that share models beside one that does not", places: SHARE_SAMPLES, hasGlassFloor: true },
];
const countRows = (places) => Math.ceil(places.length / COLUMNS);
const getSize = (places) => ({ x: DISTANCE * COLUMNS + 1, y: 4, z: DISTANCE * countRows(places) + 1 });
const VALUES_PER_STATE = 16;

const add = (a, x, y, z) => ({ x: a.x + x, y: a.y + y, z: a.z + z });

function getClearPermutation(block, [x, y, z]) {
  const corners = getCornerSteps((dx, dz) => getSteps(x + dx, y, z + dz));
  for (let turn = 0; turn < 4; turn++) {
    const turned = corners.map((_, index) => corners[(index + 4 - turn) % 4]).join();
    const shape = CLEAR_SHAPES.indexOf(`${turned}${isAboveWater(x, y, z) ? " above water" : ""}`);
    if (shape >= 0) {
      return BlockPermutation.resolve(block, {
        "shear:shape_high": Math.floor(shape / VALUES_PER_STATE),
        "shear:shape_low": shape % VALUES_PER_STATE,
        "shear:turn": turn,
      });
    }
  }
  throw new Error(`No model for the corners ${corners}`);
}

function buildPool(dimension, center, hasGlassFloor) {
  const fill = (from, to, type) => dimension.fillBlocks(new BlockVolume(add(center, ...from), add(center, ...to)), type);
  fill([-RADIUS, -1, -RADIUS], [RADIUS, -1, RADIUS], "minecraft:smooth_stone");
  // Something to look at through the water
  fill([-3, -1, -3], [-2, -1, -2], "minecraft:gold_block");
  fill([1, -1, 1], [2, -1, 2], "minecraft:red_concrete");
  if (hasGlassFloor) {
    // Shows what sticks out below the water, around the glass that shows its sides
    fill([GLASS[0] - 1, -1, GLASS[1] - 1], [RADIUS - 1, -1, RADIUS - 1], "minecraft:glass");
  }
  fill([-RADIUS, 0, -RADIUS], [RADIUS, 0, RADIUS], "minecraft:quartz_block");
  fill([1 - RADIUS, 0, 1 - RADIUS], [RADIUS - 1, 0, RADIUS - 1], "minecraft:air");
  fill([1 - RADIUS, 0, RADIUS], [RADIUS - 1, 0, RADIUS], "minecraft:glass");
  dimension.setBlockType(add(center, 0, 0, 0), "minecraft:quartz_block");
  dimension.setBlockType(add(center, GLASS[0], 0, GLASS[1]), "minecraft:glass");
}

function putSign(dimension, center, text) {
  const place = add(center, -RADIUS, 1, RADIUS);
  dimension.setBlockType(place, "minecraft:standing_sign");
  dimension.getBlock(place).getComponent("minecraft:sign").setText(text);
}

function findProblem(dimension, area, size) {
  try {
    if (dimension.containsBlock(area, { excludeTypes: ["minecraft:air"] }, false)) {
      return `This needs an empty area: ${size.x} blocks east-west, ${size.z} north-south, ${size.y} high.`;
    }
  } catch (error) {
    if (!(error instanceof UnloadedChunksError)) {
      throw error;
    }
    return "The chunks around here are not loaded yet. Wait a moment and try again.";
  }
}

/** `first` is the middle of the pool in the north west, one block above its floor. */
function buildSamples(dimension, first, { places, hasGlassFloor }) {
  const size = getSize(places);
  const corner = add(first, -RADIUS - 1, -1, -RADIUS - 1);
  const problem = findProblem(dimension, new BlockVolume(corner, add(corner, size.x - 1, size.y - 1, size.z - 1)), size);
  if (problem) {
    world.sendMessage(`§c[shear] ${problem}`);
    return;
  }
  for (const [index, { block, label }] of places.entries()) {
    const center = add(first, (index % COLUMNS) * DISTANCE, 0, Math.floor(index / COLUMNS) * DISTANCE);
    buildPool(dimension, center, hasGlassFloor);
    putSign(dimension, center, label);
    if (!block) {
      dimension.setBlockType(add(center, 0, 1, 0), "minecraft:flowing_water");
      continue;
    }
    for (const cell of CELLS) {
      dimension.setBlockPermutation(add(center, ...cell), getClearPermutation(block, cell));
    }
  }
  world.sendMessage(`[shear] Placed ${places.length} samples. Their names are on the signs in front.`);
}

system.beforeEvents.startup.subscribe(({ customCommandRegistry }) => {
  for (const set of SETS) {
    customCommandRegistry.registerCommand(
      { name: `shear:${set.name}`, description: set.description, permissionLevel: CommandPermissionLevel.Any, cheatsRequired: false },
      ({ sourceEntity: player }) => {
        if (!player) {
          return { status: CustomCommandStatus.Failure, message: "Run this as a player" };
        }
        const { x, y, z } = player.location;
        // The player ends up south of all pools, in front of the glass
        const first = { x: Math.floor(x) - (DISTANCE * (COLUMNS - 1)) / 2, y: Math.floor(y) + 1, z: Math.floor(z) - RADIUS - 3 - DISTANCE * (countRows(set.places) - 1) };
        system.run(() => buildSamples(player.dimension, first, set));
        return { status: CustomCommandStatus.Success };
      },
    );
  }
});

// For the server console: /scriptevent shear:clear <x> <y> <z>
system.afterEvents.scriptEventReceive.subscribe(({ id, message }) => {
  const set = SETS.find(({ name }) => id === `shear:${name}`);
  if (set) {
    const [x, y, z] = message.split(" ").map(Number);
    buildSamples(world.getDimension("overworld"), { x, y, z }, set);
  }
});
