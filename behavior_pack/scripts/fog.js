// The colour of everything seen from inside the fluid. Scripts know where the head of a player
// is but not the camera, so in third person the fog follows the head as well.
//
// The game brings the fog of air in slowly: each frame covers 1% of the way to the new distances
// and the new colour. Until it is there, `veil.js` colours the view. On the way out, an extremely
// thin fog is put on for a moment, of which a few frames are enough.
import { system, world } from "@minecraft/server";
import { updateHead } from "./effects.js";
import { findFluid } from "./inside.js";
import { updateVeil } from "./veil.js";

const TAG = "shear_fluid";
const LEAVING_TAG = "shear_fluid_leaving";
/** Every fluid has its own, after its id. */
const INSIDE_FOG = "inside";
const LEAVING_FOG = "leaving";
/** The fog of the way out goes on hiding that of a fluid for a while, so it is not put on for longer. */
const LEAVING_TICKS = 10;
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

/**
 * What is seen from inside the fluid that the head is in, to be called in every tick. `fluidAtFeet` is
 * what `findFluid` gives for the body.
 */
export function updateFog(player, fluidAtFeet) {
  const state = getState(player);
  const fluidAtHead = findFluid(player.dimension, player.getHeadLocation());
  const fluidId = fluidAtHead?.settings.id;
  updateVeil(player, fluidAtFeet, fluidAtHead);
  updateHead(player, fluidId);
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
