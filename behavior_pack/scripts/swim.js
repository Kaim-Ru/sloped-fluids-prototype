// Moves players in the fluid. The game treats the block as air.
//
// Up and down is mostly done with effects, which a player's own device works out by itself. A
// push from a script makes the picture shake, the more the further it is from what the device
// expects. With slow falling, the small push that keeps the sinking speed even is close to that.
// Sideways the player moves as in air, which is faster than in water. Slowing them down would need
// a push on every tick that the device does not expect. Only the current is added.
import { ButtonState, EntityComponentTypes, InputButton, InputPermissionCategory, system, world } from "@minecraft/server";
import { findFluid, getBlock } from "./inside.js";
import { updateFog } from "./fog.js";

/** What the current adds to the speed on every tick. Afloat this leads to the 0.069 of water. */
const CURRENT = { onGround: 0.01, afloat: 0.0062 };

/** The speeds of water, in blocks per tick. */
const SINKING = -0.025;
const SNEAKING = -0.185;
/** In water, this part of the speed is left after a tick. */
const WATER_KEPT = 0.8;

/** On slabs and stairs up to this height, the feet are not in the fluid, but the player is. */
const STEP_HEIGHT = 0.6;

/** Levels of levitation: 0.136 blocks per tick, and water has 0.135. */
const RISE = 2;
/** Close to the surface, so that nobody shoots out of it: 0.091 blocks per tick. */
const SURFACE = 1;
const SURFACE_DEPTH = 1;

/** Whoever falls in faster than this is braked once: 0.784 of the speed is left after a tick, in water 0.8. */
const DIVING = -0.15;
const BRAKE = 0;

/** Effects this short are given again on every tick. The game shows no icon for them. */
const EFFECT_TICKS = 1;

/** Deeper than this, the jump button swims up instead of jumping. */
const SWIM_DEPTH = 0.4;

/** Swimming against a shore jumps out of the water. */
const SHORE_LEAP = 0.42;
const SHORE_REACH = 0.5;
const LEAP_TICKS = 10;

/** What the game does in air, per tick. */
const GRAVITY = 0.08;
const SLOW_GRAVITY = 0.01;
const VERTICAL_KEPT = 0.98;
const LEVITATION = { kept: 0.784, level: 0.0098 };

/** The direction that the player presses, seen from above, with a length of 1 at most. */
function getStroke(player) {
  const { x: left, y: ahead } = player.inputInfo.getMovementVector();
  if (left === 0 && ahead === 0) return undefined;
  const yaw = (player.getRotation().y * Math.PI) / 180;
  return { x: left * Math.cos(yaw) - ahead * Math.sin(yaw), z: left * Math.sin(yaw) + ahead * Math.cos(yaw) };
}

const isJumping = (player) => player.isJumping || player.inputInfo.getButtonState(InputButton.Jump) === ButtonState.Pressed;

/** Whether the player swims against something that is low enough to climb on. */
function isAtShore(player) {
  const stroke = getStroke(player);
  if (!stroke) return false;
  const { x, y, z } = player.location;
  const reach = SHORE_REACH / Math.hypot(stroke.x, stroke.z);
  const isSolid = (height) => getBlock(player.dimension, { x: x + stroke.x * reach, y: y + height, z: z + stroke.z * reach })?.isSolid ?? false;
  return isSolid(0) && !isSolid(1) && !isSolid(2);
}

/** Set on players whose jump button is off, as that lasts longer than the scripts. */
const JUMP_IS_OFF = "shear:jump_is_off";

/** Without this the jump button jumps off the floor, instead of swimming up. It can still be read. */
function allowJumping(player, isAllowed) {
  const { inputPermissions } = player;
  const isOff = player.getDynamicProperty(JUMP_IS_OFF) === true;
  // Something else may have turned it off
  if (isOff !== isAllowed || (!isOff && !inputPermissions.isPermissionCategoryEnabled(InputPermissionCategory.Jump))) return;
  inputPermissions.setPermissionCategory(InputPermissionCategory.Jump, isAllowed);
  player.setDynamicProperty(JUMP_IS_OFF, isAllowed ? undefined : true);
}

/** The vertical speed that the game has worked out for the next tick. */
function getNextSpeed(speed, levitation) {
  if (levitation !== undefined) return speed * LEVITATION.kept + LEVITATION.level * (levitation + 1);
  return (speed - (speed < 0 ? SLOW_GRAVITY : GRAVITY)) * VERTICAL_KEPT;
}

/** A player from entering the fluid to leaving it. */
class Swimmer {
  /** The level of levitation that was given on the last tick. */
  #levitation;
  #leaptAt = -LEAP_TICKS;
  #insideAt = 0;
  #isBraking = false;

  constructor(player) {
    this.player = player;
  }

  #giveEffects(levitation) {
    const give = (effect, amplifier) => this.player.addEffect(effect, EFFECT_TICKS, { amplifier, showParticles: false });
    give("slow_falling", 0);
    if (levitation !== undefined) give("levitation", levitation);
    this.#levitation = levitation;
  }

  move({ depth, flow }) {
    const { player } = this;
    const hasJustEntered = this.#insideAt !== system.currentTick - 1;
    this.#insideAt = system.currentTick;
    const speed = player.getVelocity();
    this.#isBraking = (hasJustEntered || this.#isBraking) && speed.y < DIVING;
    if (system.currentTick - this.#leaptAt < LEAP_TICKS) return;
    const swimsUp = depth > SWIM_DEPTH && isJumping(player);
    if (swimsUp && depth < SURFACE_DEPTH && isAtShore(player)) {
      this.#leaptAt = system.currentTick;
      this.#levitation = undefined;
      player.applyKnockback({ x: 0, z: 0 }, SHORE_LEAP);
      return;
    }
    // Above the floor it does no harm, and whoever may fly starts by pressing it twice
    allowJumping(player, depth <= SWIM_DEPTH || !player.isOnGround);
    const isSinking = !swimsUp && !this.#isBraking && !player.isOnGround && speed.y <= 0;
    this.#push(speed, flow, isSinking ? this.#getSinkingSpeed(speed) : undefined);
    const rising = depth < SURFACE_DEPTH ? SURFACE : RISE;
    const braking = this.#isBraking ? BRAKE : undefined;
    this.#giveEffects(swimsUp ? rising : braking);
  }

  /** Gets faster and slower like in water. */
  #getSinkingSpeed(speed) {
    const target = this.player.isSneaking ? SNEAKING : SINKING;
    return speed.y * WATER_KEPT + target * (1 - WATER_KEPT);
  }

  /** Adds only what is missing, so that the device's own idea of the speed stays right. */
  #push(speed, flow, vertical) {
    const current = this.player.isOnGround ? CURRENT.onGround : CURRENT.afloat;
    const next = getNextSpeed(speed.y, this.#levitation);
    const push = { x: flow.x * current, y: vertical === undefined ? 0 : vertical - next, z: flow.z * current };
    if (push.x !== 0 || push.y !== 0 || push.z !== 0) this.player.applyImpulse(push);
  }

  /** Returns whether there is nothing left to remember about this player. */
  leave() {
    this.#levitation = undefined;
    allowJumping(this.player, true);
    return system.currentTick - this.#leaptAt >= LEAP_TICKS;
  }
}

const swimmers = new Map();
const isMovedOtherwise = (player) => player.isFlying || player.isGliding || player.hasComponent(EntityComponentTypes.Riding);

/** The fluid at the feet, or above the slab or stair that they stand on. */
function findFluidAround({ dimension, location }) {
  const fluid = findFluid(dimension, location);
  if (fluid) return fluid;
  const above = findFluid(dimension, { ...location, y: location.y + STEP_HEIGHT });
  return above && { ...above, depth: above.depth + STEP_HEIGHT };
}

function movePlayer(player) {
  const fluid = isMovedOtherwise(player) ? undefined : findFluidAround(player);
  let swimmer = swimmers.get(player.id);
  if (fluid) {
    if (!swimmer) swimmers.set(player.id, (swimmer = new Swimmer(player)));
    swimmer.move(fluid);
  } else if (swimmer?.leave()) {
    swimmers.delete(player.id);
  }
}

system.runInterval(() => {
  for (const player of world.getAllPlayers()) {
    movePlayer(player);
    updateFog(player, findFluid(player.dimension, player.getHeadLocation()) !== undefined);
  }
});

world.afterEvents.playerLeave.subscribe(({ playerId }) => swimmers.delete(playerId));
world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
  if (initialSpawn) allowJumping(player, true);
});
