// Colours the view of someone in a fluid that nobody can see through. The fog of the game has the
// colour of the sky at first and comes in slowly, while this is there at once. It is an entity
// at the head, and its model moves the rest of the way to the camera, see tools/veil.mjs.
import { world } from "@minecraft/server";

const VISIBLE = "shear:visible";
/** In blocks. The fog may end 3 blocks away, and the game seems not to draw what is behind it. */
const REACH = 1;

/** By player, the entity and the fluid that it is for. */
const veils = new Map();

function removeVeil(playerId) {
  const entity = veils.get(playerId)?.entity;
  if (entity?.isValid) entity.remove();
  veils.delete(playerId);
}

function isUsable({ entity, fluidId } = {}, player, wantedFluidId) {
  return fluidId === wantedFluidId && entity.isValid && entity.dimension.id === player.dimension.id;
}

function follow(entity, head) {
  const { x, y, z } = entity.location;
  if (Math.hypot(head.x - x, head.y - y, head.z - z) > REACH) entity.teleport(head);
}

/** To be called in every tick, without a fluid when nothing colours the view. */
export function updateVeil(player, fluidId) {
  if (!fluidId) {
    if (veils.has(player.id)) removeVeil(player.id);
    return;
  }
  const veil = veils.get(player.id);
  if (isUsable(veil, player, fluidId)) {
    follow(veil.entity, player.getHeadLocation());
    return;
  }
  removeVeil(player.id);
  // The model counts on this rotation
  const entity = player.dimension.spawnEntity(`${fluidId}_veil`, player.getHeadLocation(), { initialRotation: 0 });
  player.setPropertyOverrideForEntity(entity, VISIBLE, true);
  veils.set(player.id, { entity, fluidId });
}

world.afterEvents.playerLeave.subscribe(({ playerId }) => removeVeil(playerId));
