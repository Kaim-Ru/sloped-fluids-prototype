// Hides the icons of the effects that move somebody in a fluid. They are too short to get an icon,
// so this is only in case one shows up. As it hides the icons of all effects, it is not done for
// those who have others.
import { HudElement, HudVisibility, world } from "@minecraft/server";

const ELEMENTS = [HudElement.StatusEffects];
/** Set on players whose icons were hidden here, as that may last longer than the scripts. */
const IS_HIDDEN = "shear:effect_icons_are_hidden";

function setHidden(player, isHidden) {
  if ((player.getDynamicProperty(IS_HIDDEN) === true) === isHidden) return;
  const { onScreenDisplay } = player;
  // Something else may have hidden them, and would want them to stay so
  if (isHidden && onScreenDisplay.getHiddenHudElements().includes(HudElement.StatusEffects)) return;
  onScreenDisplay.setHudVisibility(isHidden ? HudVisibility.Hide : HudVisibility.Reset, ELEMENTS);
  player.setDynamicProperty(IS_HIDDEN, isHidden ? true : undefined);
}

/**
 * To be called in every tick, for everybody. `ownEffects` are the ones that the fluid gives, for
 * `longest` ticks at most. The same ones from a potion last longer.
 */
export function updateEffectIcons(player, isMovedByFluid, ownEffects, longest) {
  if (!isMovedByFluid && !player.getDynamicProperty(IS_HIDDEN)) return;
  const effects = player.getEffects();
  const isOwn = ({ typeId, duration }) => ownEffects.includes(typeId.replace("minecraft:", "")) && duration >= 0 && duration <= longest;
  // On the way out, the last ones take a moment to end
  setHidden(player, effects.every(isOwn) && (isMovedByFluid || effects.length > 0));
}

world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
  if (initialSpawn) setHidden(player, false);
});
