// The colour of everything seen from inside the fluid. Scripts know where the head of a player
// is but not the camera, so in third person the fog follows the head as well.
//
// The game brings the fog of air in slowly: each frame covers 1% of the way to the new distances.
// So an extreme fog is put on for a moment first, of which a few frames are enough. Its colour is
// as slow and starts with that of the sky. Where that stands out, `veil.js` colours the view
// instead. The extreme fog would hide that, too.
import { system, world } from "@minecraft/server";
import { fluids } from "./fluids.js";
import { findFluid } from "./inside.js";
import { updateVeil } from "./veil.js";

const TAG = "shear_fluid";
const RUSH_TAG = "shear_fluid_rush";
/** Every fluid has its own, after its id. */
const INSIDE_FOG = "inside";
const ENTERING_FOG = "entering";
const LEAVING_FOG = "leaving";
/** Stronger, as the extreme fog of the way in still has to be undone. */
const LEAVING_SOON_FOG = "leaving_soon";
const SOON_TICKS = 40;
const RUSH_TICKS = 10;
/** Fog takes about this long to reach the screen, so it is put on this much before the head gets in. */
const TICKS_AHEAD = 3;
/** For those who sink slowly, in blocks. */
const MARGIN = 0.1;

/** By player, the fluid that the head is in and the tick the extreme fog ends, if it is on. */
const states = new Map();

const pushFog = (player, fluidId, fog, tag) =>
  player.runCommand(`fog @s push ${fluidId}_${fog} ${tag}`);
const removeFog = (player, tag) => player.runCommand(`fog @s remove ${tag}`);

function getState(player) {
  let state = states.get(player.id);
  if (!state) {
    // The game saves the fog of a player, so there may be some from the last time
    removeFog(player, TAG);
    removeFog(player, RUSH_TAG);
    state = { fluidId: undefined, changedAt: 0, rushEndsAt: undefined };
    states.set(player.id, state);
  }
  return state;
}

function endRush(player, state) {
  if (state.rushEndsAt === undefined) return;
  removeFog(player, RUSH_TAG);
  state.rushEndsAt = undefined;
}

const hasVeil = (fluidId) => fluids.get(fluidId)?.hasVeil ?? false;

/**
 * What hurries the fog, if anything. On the way out it goes on hiding the fog for a while, also
 * from someone who comes back in. So it must not be stronger than needed.
 */
function getRushFog(state, fluidId) {
  if (fluidId) return hasVeil(fluidId) ? undefined : ENTERING_FOG;
  const hasRushed = !hasVeil(state.fluidId) && system.currentTick - state.changedAt < SOON_TICKS;
  return hasRushed ? LEAVING_SOON_FOG : LEAVING_FOG;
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
  updateVeil(player, hasVeil(fluidId) ? fluidId : undefined);
  if (state.fluidId === fluidId) {
    if (system.currentTick >= state.rushEndsAt) endRush(player, state);
    return;
  }
  endRush(player, state);
  if (state.fluidId) removeFog(player, TAG);
  if (fluidId) pushFog(player, fluidId, INSIDE_FOG, TAG);
  const rushFog = getRushFog(state, fluidId);
  if (rushFog) {
    pushFog(player, fluidId ?? state.fluidId, rushFog, RUSH_TAG);
    state.rushEndsAt = system.currentTick + RUSH_TICKS;
  }
  state.fluidId = fluidId;
  state.changedAt = system.currentTick;
}

world.afterEvents.playerLeave.subscribe(({ playerId }) =>
  states.delete(playerId),
);
