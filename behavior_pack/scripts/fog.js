// The colour of everything seen from inside the fluid. Scripts know where the head of a player
// is but not the camera, so in third person the fog follows the head as well.
//
// The game brings the fog of air in slowly: each frame covers 1% of the way to the new distances
// and the new colour. Until it is there, `veil.js` colours the view. On the way out, an extremely
// thin fog is put on for a moment, of which a few frames are enough.
import { system, world } from "@minecraft/server";
import { findFluid } from "./inside.js";
import { updateVeil } from "./veil.js";

const TAG = "shear_fluid";
const LEAVING_TAG = "shear_fluid_leaving";
/** Every fluid has its own, after its id. */
const INSIDE_FOG = "inside";
const LEAVING_FOG = "leaving";
/** The fog of the way out goes on hiding that of a fluid for a while, so it is not put on for longer. */
const LEAVING_TICKS = 10;
/** Fog takes about this long to reach the screen, so it is put on this much before the head gets in. */
const TICKS_AHEAD = 3;
/** For those who sink slowly, in blocks. */
const MARGIN = 0.1;

/** By player, the fluid that the head is in and the tick the fog of the way out ends, if it is on. */
const states = new Map();

const pushFog = (player, fluidId, fog, tag) =>
  player.runCommand(`fog @s push ${fluidId}_${fog} ${tag}`);
const removeFog = (player, tag) => player.runCommand(`fog @s remove ${tag}`);

function getState(player) {
  let state = states.get(player.id);
  if (!state) {
    // The game saves the fog of a player, so there may be some from the last time
    removeFog(player, TAG);
    removeFog(player, LEAVING_TAG);
    state = { fluidId: undefined, leavingEndsAt: undefined };
    states.set(player.id, state);
  }
  return state;
}

function endLeaving(player, state) {
  if (state.leavingEndsAt === undefined) return;
  removeFog(player, LEAVING_TAG);
  state.leavingEndsAt = undefined;
}

/** How far feet can go down before they stand on something. */
function getRoomBelow(dimension, { x, y, z }, reach) {
  const hit = dimension.getBlockFromRay(
    { x, y: y + 0.1, z },
    { x: 0, y: -1, z: 0 },
    // It misses blocks that are only just within the distance
    { maxDistance: reach + 2, includePassableBlocks: false },
  );
  if (!hit) return reach;
  // The top of a full block is given as 0 instead of 1
  const floor = hit.block.y + (hit.faceLocation.y || 1);
  return Math.min(Math.max(y - floor, 0), reach);
}

/** The fluid that the head is in, or is about to get into at the speed it has. */
function findFluidAtHead(player) {
  const { dimension, location } = player;
  const head = player.getHeadLocation();
  const fluid = findFluid(dimension, head);
  if (fluid) return fluid;
  const speed = player.getVelocity();
  // On the way out the fog ends right at the surface
  if (speed.y > 0) return undefined;
  for (let ticks = 0; ticks <= TICKS_AHEAD; ticks++) {
    const drop = MARGIN - speed.y * ticks;
    const x = head.x + speed.x * ticks;
    const z = head.z + speed.z * ticks;
    if (!findFluid(dimension, { x, y: head.y - drop, z })) continue;
    // In shallow fluid the feet stop before the head gets in
    const room = getRoomBelow(dimension, { x, y: location.y, z }, drop);
    const reached = findFluid(dimension, { x, y: head.y - room, z });
    if (reached) return reached;
  }
  return undefined;
}

/** What is seen from inside the fluid that the head is in, to be called in every tick. */
export function updateFog(player) {
  const state = getState(player);
  const fluidId = findFluidAtHead(player)?.settings.id;
  updateVeil(player, fluidId);
  if (state.fluidId === fluidId) {
    if (system.currentTick >= state.leavingEndsAt) endLeaving(player, state);
    return;
  }
  endLeaving(player, state);
  if (state.fluidId) removeFog(player, TAG);
  if (fluidId) {
    pushFog(player, fluidId, INSIDE_FOG, TAG);
  } else {
    pushFog(player, state.fluidId, LEAVING_FOG, LEAVING_TAG);
    state.leavingEndsAt = system.currentTick + LEAVING_TICKS;
  }
  state.fluidId = fluidId;
}

world.afterEvents.playerLeave.subscribe(({ playerId }) =>
  states.delete(playerId),
);
