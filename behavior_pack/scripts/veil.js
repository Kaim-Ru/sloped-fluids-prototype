// Colours the view of someone in a fluid. The fog of the game has the colour of the sky at first
// and comes in slowly, while this is there at once. It is an entity near the head, and its model
// moves the rest of the way to the camera, see tools/veil.mjs.
//
// The entity is there as soon as the body is in the fluid. Only the game of the player knows where
// the camera is in every frame, so that decides whether it is below the surface. Scripts would be
// late, and it would flicker for those who bob up and down.
import { world } from "@minecraft/server";

const VISIBLE = "shear:visible";
const SURFACE = "shear:surface";
/** The surface for someone deep in the fluid, whose camera may be anywhere. */
const EVERYWHERE = 2000;
const DEEP = 1;
/** In blocks. Smaller changes of the surface are not worth telling. */
const SURFACE_STEP = 0.01;
/** In blocks. The fog may end 3 blocks away, and the game seems not to draw what is behind it. */
const REACH = 1;
/** Enough for bobbing up and down. */
const REACH_UP = 2;

/** By player, the entity, the fluid that it is for and the surface that it knows. */
const veils = new Map();

function removeVeil(playerId) {
  const entity = veils.get(playerId)?.entity;
  if (entity?.isValid) entity.remove();
  veils.delete(playerId);
}

function isUsable({ entity, fluidId }, player, wantedFluidId) {
  return fluidId === wantedFluidId && entity.isValid && entity.dimension.id === player.dimension.id;
}

/** The height stays as long as it can, as the camera is compared with it. */
function follow(entity, head) {
  const { x, y, z } = entity.location;
  const isTooFar = Math.abs(head.y - y) > REACH_UP;
  if (isTooFar || Math.hypot(head.x - x, head.z - z) > REACH) entity.teleport({ ...head, y: isTooFar ? head.y : y });
}

function spawnVeil(player, fluidId) {
  // The model counts on this rotation
  const entity = player.dimension.spawnEntity(`${fluidId}_veil`, player.getHeadLocation(), { initialRotation: 0 });
  player.setPropertyOverrideForEntity(entity, VISIBLE, true);
  const veil = { entity, fluidId, surface: undefined };
  veils.set(player.id, veil);
  return veil;
}

function getSurface(player, fluidAtFeet, fluidAtHead) {
  if (!fluidAtHead) return player.location.y + fluidAtFeet.depth;
  return fluidAtHead.depth > DEEP ? EVERYWHERE : player.getHeadLocation().y + fluidAtHead.depth;
}

/** To be called in every tick, with what `findFluid` gives for the body and the head. */
export function updateVeil(player, fluidAtFeet, fluidAtHead) {
  const fluidId = (fluidAtHead ?? fluidAtFeet)?.settings.id;
  let veil = veils.get(player.id);
  if (veil && !isUsable(veil, player, fluidId)) {
    removeVeil(player.id);
    veil = undefined;
  }
  if (!fluidId) return;
  veil ??= spawnVeil(player, fluidId);
  follow(veil.entity, player.getHeadLocation());
  const surface = getSurface(player, fluidAtFeet, fluidAtHead);
  if (Math.abs(surface - veil.surface) < SURFACE_STEP) return;
  veil.entity.setProperty(SURFACE, surface);
  veil.surface = surface;
}

world.afterEvents.playerLeave.subscribe(({ playerId }) => removeVeil(playerId));
