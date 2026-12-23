// "/shear:swim" puts a player into the fluid in several ways, one after the other. How much the
// picture shakes with each of them can only be measured in a recording of the screen.
import { BlockVolume, CommandPermissionLevel, CustomCommandStatus, system } from "@minecraft/server";
import { FLUID } from "./surface.js";

const SIZE = 5;
const DEPTH = 12;
/** From the player to the tank. */
const DISTANCE = 8;
const TICKS = 40;
const PAUSE_TICKS = 25;

const PHASES = [
  { title: "1 sink", height: 9 },
  { title: "2 HOLD D - sink sideways", height: 9, isSideways: true, pause: PAUSE_TICKS },
  { title: "3 HOLD SPACE - swim up", height: 3, pause: PAUSE_TICKS },
];

const getTank = ({ x, y, z }) => ({ x: Math.floor(x) + DISTANCE, y: Math.floor(y), z: Math.floor(z) - Math.floor(SIZE / 2) });
const getOutside = ({ x, y, z }) => new BlockVolume({ x: x - 1, y, z: z - 1 }, { x: x + SIZE, y: y + DEPTH, z: z + SIZE });
const getInside = ({ x, y, z }) => new BlockVolume({ x, y: y + 1, z }, { x: x + SIZE - 1, y: y + DEPTH, z: z + SIZE - 1 });

/** The wall in front of the player is a chessboard, to measure the picture against. */
function buildTank(dimension, corner) {
  dimension.fillBlocks(getOutside(corner), "minecraft:white_concrete");
  for (let y = 0; y <= DEPTH; y++) {
    for (let z = -1; z <= SIZE; z++) {
      if ((y + z) % 2 === 0) dimension.setBlockType({ x: corner.x + SIZE, y: corner.y + y, z: corner.z + z }, "minecraft:black_concrete");
    }
  }
  dimension.fillBlocks(getInside(corner), FLUID);
}

async function runPhase(player, { title, height, isSideways, pause = 0 }, tank) {
  const speeds = [];
  // Sideways is to the right, towards larger z
  const start = { x: tank.x + SIZE / 2, y: tank.y + height, z: tank.z + (isSideways ? 0.6 : SIZE / 2) };
  for (let tick = -pause; tick < TICKS && player.isValid; tick++) {
    if (tick <= 0) player.teleport(start, { rotation: { x: 0, y: -90 } });
    player.onScreenDisplay.setActionBar(title);
    const before = player.location;
    await system.waitTicks(1);
    const after = player.location;
    speeds.push([after.y - before.y, after.z - before.z].map((value) => Number(value.toFixed(3))));
  }
  return { title, speeds };
}

async function runTest(player) {
  const { dimension, location } = player;
  const tank = getTank(location);
  try {
    if (dimension.containsBlock(getOutside(tank), { excludeTypes: ["minecraft:air"] })) {
      player.sendMessage("§c[shear] This needs an empty area to the east: 14 blocks long, 7 wide, 13 high.");
      return;
    }
  } catch {
    player.sendMessage("§c[shear] The chunks around here are not loaded yet. Wait a moment and try again.");
    return;
  }
  const results = [];
  try {
    buildTank(dimension, tank);
    for (const phase of PHASES) {
      results.push(await runPhase(player, phase, tank));
      if (!player.isValid) return;
    }
    player.sendMessage("[shear] Done.");
  } finally {
    if (player.isValid) player.teleport(location);
    dimension.fillBlocks(getOutside(tank), "minecraft:air");
    for (const result of results) console.warn(`SHEAR_SWIM ${JSON.stringify(result)}`);
  }
}

let isRunning = false;

async function startTest(player) {
  if (isRunning) return;
  if (player.isFlying) {
    player.sendMessage("§c[shear] Stop flying first.");
    return;
  }
  isRunning = true;
  try {
    await runTest(player);
  } finally {
    isRunning = false;
  }
}

system.beforeEvents.startup.subscribe(({ customCommandRegistry }) => {
  customCommandRegistry.registerCommand(
    { name: "shear:swim", description: "Moves you in several ways, to measure in a recording how much each one shakes", permissionLevel: CommandPermissionLevel.Any, cheatsRequired: false },
    ({ sourceEntity: player }) => {
      if (player?.typeId !== "minecraft:player") return { status: CustomCommandStatus.Failure, message: "Run this as a player" };
      system.run(() => startTest(player));
      return { status: CustomCommandStatus.Success };
    },
  );
});

// For the console and tests, which cannot run custom commands as a player
system.afterEvents.scriptEventReceive.subscribe(({ id, sourceEntity }) => {
  if (id === "shear:swim" && sourceEntity) startTest(sourceEntity);
});
