// The colour of everything seen from inside the fluid. Scripts know where the head of a player
// is but not the camera, so in third person the fog follows the head as well.
import { world } from "@minecraft/server";

const FOG = "shear:inside_fluid";
const TAG = "shear_fluid";

/** By player, whether the fog is on. */
const isFoggy = new Map();

const removeFog = (player) => player.runCommand(`fog @s remove ${TAG}`);

export function updateFog(player, isInside) {
  // The game saves the fog of a player, so there may be some from the last time
  if (!isFoggy.has(player.id)) removeFog(player);
  else if (isFoggy.get(player.id) === isInside) return;
  if (isInside) player.runCommand(`fog @s push ${FOG} ${TAG}`);
  else if (isFoggy.get(player.id)) removeFog(player);
  isFoggy.set(player.id, isInside);
}

world.afterEvents.playerLeave.subscribe(({ playerId }) => isFoggy.delete(playerId));
