// "/shear:pools" puts a large pool of every fluid there is in front of the player: water and lava
// of the game, and all of those in fluids/.
import { BlockVolume, CommandPermissionLevel, CustomCommandStatus, system, world } from "@minecraft/server";
import { fluids } from "./fluids.js";
import { add, findProblem } from "./pools.js";

const WALL = "minecraft:dirt";
/** The inside of each pool. Neighbours share the wall between them. */
const WIDTH = 16;
const DEPTH = 5;
const PITCH = WIDTH + 1;
/** From the player to the closest wall. */
const DISTANCE = 3;
/** So that the fluids do not all work out their shapes in the same tick. */
const TICKS_BETWEEN = 5;

const listFluids = () => ["minecraft:water", "minecraft:lava", ...fluids.keys()];

/** As close to a square as possible. */
function planPools(fluidIds) {
  const columns = Math.ceil(Math.sqrt(fluidIds.length));
  const rows = Math.ceil(fluidIds.length / columns);
  return {
    sizeX: columns * PITCH + 1,
    sizeZ: rows * PITCH + 1,
    pools: fluidIds.map((fluidId, index) => ({ fluidId, x: (index % columns) * PITCH, z: Math.floor(index / columns) * PITCH })),
  };
}

/** On the ground, even for someone who flies. */
function findStart(player, { sizeX, sizeZ }) {
  const x = Math.floor(player.location.x);
  const z = Math.floor(player.location.z);
  const ground = player.dimension.getBlockBelow(player.location, { includeLiquidBlocks: false, includePassableBlocks: false });
  const y = ground ? ground.y + 1 : Math.floor(player.location.y);
  const view = player.getViewDirection();
  const place = (center, size, direction) => (direction > 0 ? center + DISTANCE : center - DISTANCE - size + 1);
  if (Math.abs(view.x) > Math.abs(view.z)) {
    return { x: place(x, sizeX, view.x), y, z: z - Math.floor(sizeZ / 2) };
  }
  return { x: x - Math.floor(sizeX / 2), y, z: place(z, sizeZ, view.z) };
}

const toText = ({ x, y, z }) => `${x} ${y} ${z}`;

async function buildFluidPools(player) {
  const { dimension } = player;
  const plan = planPools(listFluids());
  const start = findStart(player, plan);
  const end = add(start, plan.sizeX - 1, DEPTH, plan.sizeZ - 1);
  const problem = findProblem(dimension, new BlockVolume(start, end));
  if (problem) {
    player.sendMessage(`§c[shear] ${problem}`);
    return;
  }
  for (const { fluidId, x, z } of plan.pools) {
    const corner = add(start, x, 0, z);
    dimension.fillBlocks(new BlockVolume(corner, add(corner, PITCH, DEPTH, PITCH)), WALL);
    dimension.fillBlocks(new BlockVolume(add(corner, 1, 1, 1), add(corner, WIDTH, DEPTH, WIDTH)), fluidId);
    await system.waitTicks(TICKS_BETWEEN);
  }
  world.sendMessage(`[shear] ${plan.pools.length} pools are ready. To remove them: /fill ${toText(start)} ${toText(end)} air`);
}

system.beforeEvents.startup.subscribe(({ customCommandRegistry }) => {
  customCommandRegistry.registerCommand(
    { name: "shear:pools", description: "Places a large pool of every fluid", permissionLevel: CommandPermissionLevel.Any, cheatsRequired: false },
    ({ sourceEntity: player }) => {
      if (!player) {
        return { status: CustomCommandStatus.Failure, message: "Run this as a player" };
      }
      system.run(() => buildFluidPools(player));
      return { status: CustomCommandStatus.Success };
    },
  );
});
