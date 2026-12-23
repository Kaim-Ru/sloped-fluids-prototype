// "/shear:race" starts real water and the sheared fluid in the same tick, counts their cells
// in every tick and tells when each of them came to rest: first spreading, then draining.
import { CommandPermissionLevel, CustomCommandStatus, TicksPerSecond, system, world } from "@minecraft/server";
import { WATER, buildPools, findStart, getInside, pourSources, removePools, takeSources } from "./pools.js";
import { FLUID } from "./surface.js";

const COUNTDOWN_SECONDS = 3;
/** Both move at least every 5 ticks until they are done. Draining may pause for longer. */
const REST_TICKS = 50;
const LONGEST_TICKS = 400;

let isRunning = false;

const countCells = (dimension, corner, types) =>
  dimension.getBlocks(getInside(corner), { includeTypes: types }, true).getCapacity();

const toSeconds = (ticks) => (ticks / TicksPerSecond).toFixed(2);

function showOnScreen(dimension, text) {
  for (const player of dimension.getPlayers()) player.onScreenDisplay.setActionBar(text);
}

/** Watches until nothing has changed for a while. */
async function watch(dimension, pools, title) {
  const lanes = pools.flatMap(({ pool, real, copy }) => [
    { name: pool.name, corner: real, types: WATER },
    { name: pool.name, corner: copy, types: [FLUID] },
  ]);
  for (const lane of lanes) Object.assign(lane, { cells: countCells(dimension, lane.corner, lane.types), restedAt: 0 });
  const start = system.currentTick;
  let lastChange = 0;
  for (let tick = 0; tick - lastChange < REST_TICKS && tick < LONGEST_TICKS; tick = system.currentTick - start) {
    await system.waitTicks(1);
    const now = system.currentTick - start;
    for (const lane of lanes) {
      const cells = countCells(dimension, lane.corner, lane.types);
      if (cells !== lane.cells) {
        lane.cells = cells;
        lane.restedAt = now;
        lastChange = now;
      }
    }
    const lines = pools.map(({ pool }, index) => `${pool.name}  Water ${lanes[index * 2].cells}  Custom ${lanes[index * 2 + 1].cells}`);
    showOnScreen(dimension, [`${title} ${toSeconds(now)}s`, ...lines].join("\n"));
  }
  return pools.map(({ pool }, index) => ({ name: pool.name, water: lanes[index * 2], fluid: lanes[index * 2 + 1] }));
}

function report(title, results) {
  world.sendMessage(`§e[shear] ${title}`);
  for (const { name, water, fluid } of results) {
    const difference = fluid.restedAt - water.restedAt;
    const verdict = difference === 0 ? "§aSame" : `§6Custom is ${Math.abs(difference)} ${Math.abs(difference) === 1 ? "tick" : "ticks"} ${difference > 0 ? "slower" : "faster"}`;
    const cells = water.cells === fluid.cells ? "" : ` §cDifferent block counts (water ${water.cells}, custom ${fluid.cells})`;
    world.sendMessage(`  ${name}: Water ${water.restedAt} ticks (${toSeconds(water.restedAt)}s), Custom ${fluid.restedAt} ticks (${toSeconds(fluid.restedAt)}s) ${verdict}${cells}`);
  }
  console.warn(`SHEAR_RACE ${JSON.stringify(results.map(({ water, fluid }) => [water.restedAt, fluid.restedAt, water.cells, fluid.cells]))}`);
}

async function race(dimension, start) {
  const pools = buildPools(dimension, start);
  if (!pools) return;
  world.sendMessage("[shear] West: real water. East: custom fluid. Comparing how fast they spread and drain.");
  for (let left = COUNTDOWN_SECONDS; left > 0; left--) {
    showOnScreen(dimension, `Starting in ${left}...`);
    await system.waitTicks(TicksPerSecond);
  }
  pourSources(dimension, pools);
  report("Time to finish spreading", await watch(dimension, pools, "Spreading"));
  takeSources(dimension, pools);
  report("Time to drain after removing the sources", await watch(dimension, pools, "Draining"));
  removePools(dimension, pools);
  world.sendMessage("[shear] Done. The floor and walls are removed, so you can run it here again.");
}

async function startRace(dimension, start) {
  if (isRunning) {
    world.sendMessage("§c[shear] The previous race is still running.");
    return;
  }
  isRunning = true;
  try {
    await race(dimension, start);
  } finally {
    isRunning = false;
  }
}

system.beforeEvents.startup.subscribe(({ customCommandRegistry }) => {
  customCommandRegistry.registerCommand(
    { name: "shear:race", description: "Measures how fast real water and the sheared block flow", permissionLevel: CommandPermissionLevel.Any, cheatsRequired: false },
    ({ sourceEntity: player }) => {
      if (!player) {
        return { status: CustomCommandStatus.Failure, message: "Run this as a player" };
      }
      system.run(() => startRace(player.dimension, findStart(player)));
      return { status: CustomCommandStatus.Success };
    },
  );
});

// For the server console: /scriptevent shear:race <x> <y> <z>
system.afterEvents.scriptEventReceive.subscribe(({ id, message }) => {
  if (id === "shear:race") {
    const [x, y, z] = message.split(" ").map(Number);
    startRace(world.getDimension("overworld"), { x, y, z });
  }
});
