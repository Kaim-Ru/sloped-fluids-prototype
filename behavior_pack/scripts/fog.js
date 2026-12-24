// The colour of everything seen from inside the fluid. Scripts know where the head of a player
// is but not the camera, so in third person the fog follows the head as well.
//
// The game brings the fog of air in slowly: each frame covers 1% of the way to the new distances.
// So an extreme fog is put on for a moment first, of which a few frames are enough.
import { system, world } from "@minecraft/server";
import { findFluid } from "./inside.js";

const TAG = "shear_fluid";
const RUSH_TAG = "shear_fluid_rush";
const INSIDE_FOG = "shear:inside_fluid";
const ENTERING_FOG = "shear:entering_fluid";
const LEAVING_FOG = "shear:leaving_fluid";
/** Stronger, as the extreme fog of the way in still has to be undone. */
const LEAVING_SOON_FOG = "shear:leaving_fluid_soon";
const SOON_TICKS = 40;
const RUSH_TICKS = 10;
/** Fog takes about this long to reach the screen, so it is put on this much before the head gets in. */
const TICKS_AHEAD = 3;
/** For those who sink slowly, in blocks. */
const MARGIN = 0.1;

/** By player, whether the head is inside and the tick the extreme fog ends, if it is on. */
const states = new Map();

const pushFog = (player, fog, tag) =>
  player.runCommand(`fog @s push ${fog} ${tag}`);
const removeFog = (player, tag) => player.runCommand(`fog @s remove ${tag}`);

function getState(player) {
  let state = states.get(player.id);
  if (!state) {
    // The game saves the fog of a player, so there may be some from the last time
    removeFog(player, TAG);
    removeFog(player, RUSH_TAG);
    state = { isInside: false, changedAt: 0, rushEndsAt: undefined };
    states.set(player.id, state);
  }
  return state;
}

function endRush(player, state) {
  if (state.rushEndsAt === undefined) return;
  removeFog(player, RUSH_TAG);
  state.rushEndsAt = undefined;
}

/**
 * What hurries the fog on the way out goes on hiding it for a while, also from someone who comes
 * back in. So it must not be stronger than needed.
 */
function getRushFog(state, isInside) {
  if (isInside) return ENTERING_FOG;
  return system.currentTick - state.changedAt < SOON_TICKS
    ? LEAVING_SOON_FOG
    : LEAVING_FOG;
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

/** Whether the head is in the fluid, or is about to get in at the speed it has. */
function isHeadInside(player) {
  const { dimension, location } = player;
  const head = player.getHeadLocation();
  if (findFluid(dimension, head)) return true;
  const speed = player.getVelocity();
  // On the way out the fog ends right at the surface
  if (speed.y > 0) return false;
  for (let ticks = 0; ticks <= TICKS_AHEAD; ticks++) {
    const drop = MARGIN - speed.y * ticks;
    const x = head.x + speed.x * ticks;
    const z = head.z + speed.z * ticks;
    if (!findFluid(dimension, { x, y: head.y - drop, z })) continue;
    // In shallow fluid the feet stop before the head gets in
    const room = getRoomBelow(dimension, { x, y: location.y, z }, drop);
    if (findFluid(dimension, { x, y: head.y - room, z })) return true;
  }
  return false;
}

export function updateFog(player) {
  const state = getState(player);
  const isInside = isHeadInside(player);
  if (state.isInside === isInside) {
    if (system.currentTick >= state.rushEndsAt) endRush(player, state);
    return;
  }
  endRush(player, state);
  if (isInside) pushFog(player, INSIDE_FOG, TAG);
  else removeFog(player, TAG);
  pushFog(player, getRushFog(state, isInside), RUSH_TAG);
  state.isInside = isInside;
  state.changedAt = system.currentTick;
  state.rushEndsAt = system.currentTick + RUSH_TICKS;
}

world.afterEvents.playerLeave.subscribe(({ playerId }) =>
  states.delete(playerId),
);
