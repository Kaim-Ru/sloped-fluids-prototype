// Moves players in the fluid, and puts out their fire. The game treats the block as air.
//
// Up and down is done with effects, which a player's own device works out by itself. Pushes that
// kept the sinking speed even made the picture shake, however small. Only getting ashore is a push.
// Sideways the player moves as in air, which is faster than in water. Slowing them down would need
// a push on every tick that the device does not expect. Only the current is added.
import {
  ButtonState,
  EntityComponentTypes,
  InputButton,
  InputPermissionCategory,
  system,
  world,
} from "@minecraft/server";
import { findFluid } from "./inside.js";
import { updateEffectIcons } from "./effect-icons.js";
import { updateBody } from "./effects.js";
import { updateFog } from "./fog.js";

/** What the current adds to the speed on every tick. Afloat this leads to the 0.069 of water. */
const CURRENT = { onGround: 0.01, afloat: 0.0062 };

/** With levitation, `kept` of a speed is left, and `level` is added for each level from 1 on. */
const LEVITATION = { kept: 0.784, level: 0.0098 };
const levitate = (speed, level) =>
  speed * LEVITATION.kept + LEVITATION.level * (level + 1);

/**
 * Whoever dives in faster than this, in blocks per tick, gets levitation until they are slower. It
 * leaves 0.784 of the speed on every tick, and water leaves 0.8. After that there is only slow
 * falling, which gets faster and faster. Braking again and again would keep the speed of water, but
 * the picture shakes.
 */
const SINKING = -0.03;
const SNEAKING = -0.205;
const BRAKE = 0;

/** On slabs and stairs up to this height, the feet are not in the fluid, but the player is. */
const STEP_HEIGHT = 0.6;

/** A level of levitation. It moves like the jump button in water, by 0.136 blocks per tick. */
const RISE = 2;

/**
 * Effects this short are given again on every tick. The game shows no icon for them.
 *
 * Their time does not run with the ticks of the server, but with the inputs it gets from the
 * player's device. Depending on how the two clocks lie, an input can come just too late for a tick,
 * and two are worked off in a later one. The second would be without the effect, and the picture
 * would shake. An effect that is still there from the last tick shows that an input is late, so
 * then it is given for one more.
 */
const EFFECT_TICKS = { usual: 1, inputIsLate: 2 };
const EFFECTS = ["slow_falling", "levitation"];

/**
 * The game only counts a player as in water when the feet are deeper than this. Higher up they fall
 * as in air, so whoever holds the jump button bobs up and down at the surface.
 */
const SWIM_DEPTH = 0.4;

/**
 * Water throws up whoever swims against a wall, as soon as there is no water this far above the
 * feet. This is what gets them ashore. The speed is 0.3, and the jump button adds 0.04.
 *
 * Here it is a single push. Water does it on every tick, but the speed that the server knows can be
 * some ticks old. Then each tick would add to what the last ones have done already, which threw
 * players up by several blocks. `pause` is longer than any such delay, in ticks.
 */
const CLIMB = { speed: 0.34, room: 0.6, pause: 10 };
/** From the middle of a player to the sides, and how far from a wall still counts as touching. */
const HALF_WIDTH = 0.3;
const TOUCH = 0.05;
/** Above the feet. The second one finds shores that only have an upper half. */
const TOUCHING_HEIGHTS = [0.1, 0.6];

/** The direction that the player presses, seen from above, with a length of 1 at most. */
function getStroke(player) {
  const { x: left, y: ahead } = player.inputInfo.getMovementVector();
  if (left === 0 && ahead === 0) return undefined;
  const yaw = (player.getRotation().y * Math.PI) / 180;
  return {
    x: left * Math.cos(yaw) - ahead * Math.sin(yaw),
    z: left * Math.sin(yaw) + ahead * Math.cos(yaw),
  };
}

const isJumping = (player) =>
  player.isJumping ||
  player.inputInfo.getButtonState(InputButton.Jump) === ButtonState.Pressed;

/** How far it is from a point to something solid in this direction, along x or z. */
function getDistanceToWall(dimension, from, direction) {
  const options = { maxDistance: 1, includePassableBlocks: false };
  const hit = dimension.getBlockFromRay(from, direction, options);
  if (!hit) return Infinity;
  const axis = direction.x === 0 ? "z" : "x";
  // The far side of a full block is given as 0 instead of 1
  const face = hit.faceLocation[axis] || (direction[axis] < 0 ? 1 : 0);
  return Math.abs(hit.block[axis] + face - from[axis]);
}

/** Whether the player swims against something solid. */
function isAgainstWall(player) {
  const stroke = getStroke(player);
  if (!stroke) return false;
  const { dimension, location } = player;
  const touches = (direction, side, height) => {
    const from = {
      x: location.x + direction.z * side,
      y: location.y + height,
      z: location.z + direction.x * side,
    };
    return (
      getDistanceToWall(dimension, from, direction) < HALF_WIDTH + TOUCH
    );
  };
  const directions = [
    { x: Math.sign(stroke.x), y: 0, z: 0 },
    { x: 0, y: 0, z: Math.sign(stroke.z) },
  ].filter(({ x, z }) => x !== 0 || z !== 0);
  const edge = HALF_WIDTH - 0.01;
  return directions.some((direction) =>
    TOUCHING_HEIGHTS.some(
      (height) =>
        touches(direction, -edge, height) || touches(direction, edge, height),
    ),
  );
}

/** Set on players whose jump button is off, as that lasts longer than the scripts. */
const JUMP_IS_OFF = "shear:jump_is_off";

/** Without this the jump button jumps off the floor, instead of swimming up. It can still be read. */
function allowJumping(player, isAllowed) {
  const { inputPermissions } = player;
  const isOff = player.getDynamicProperty(JUMP_IS_OFF) === true;
  // Something else may have turned it off
  if (
    isOff !== isAllowed ||
    (!isOff &&
      !inputPermissions.isPermissionCategoryEnabled(
        InputPermissionCategory.Jump,
      ))
  )
    return;
  inputPermissions.setPermissionCategory(
    InputPermissionCategory.Jump,
    isAllowed,
  );
  player.setDynamicProperty(JUMP_IS_OFF, isAllowed ? undefined : true);
}

/** A player from entering the fluid to leaving it. */
class Swimmer {
  /** The level of levitation that was given on the last tick, if any. */
  #levitation;
  /** Until the speed from outside is gone. */
  #isDiving = true;
  #climbedAt = -Infinity;

  constructor(player) {
    this.player = player;
  }

  #giveEffects(levitation) {
    const { player } = this;
    // A potion lasts longer than what is given here
    const left = player.getEffect("slow_falling")?.duration ?? 0;
    const isInputLate = left > 0 && left <= EFFECT_TICKS.inputIsLate;
    const ticks = isInputLate ? EFFECT_TICKS.inputIsLate : EFFECT_TICKS.usual;
    const give = (effect, amplifier) =>
      player.addEffect(effect, ticks, { amplifier, showParticles: false });
    give("slow_falling", 0);
    if (levitation !== undefined) give("levitation", levitation);
    this.#levitation = levitation;
  }

  move({ depth, flow }) {
    const { player } = this;
    const isSwimming = depth > SWIM_DEPTH;
    // Above the floor it does no harm, and whoever may fly starts by pressing it twice
    allowJumping(player, !isSwimming || !player.isOnGround);
    this.#drift(flow);
    if (isSwimming) {
      this.#climb(depth);
      this.#giveEffects(this.#chooseLevitation());
    } else {
      this.#levitation = undefined;
      this.#isDiving = true;
    }
  }

  #chooseLevitation() {
    const { player } = this;
    const { y: known } = player.getVelocity();
    // What was given on the last tick does not show in the speed yet
    const speed =
      this.#levitation === undefined ? known : levitate(known, this.#levitation);
    if (isJumping(player)) {
      this.#isDiving = false;
      return RISE;
    }
    const fastest = player.isSneaking ? SNEAKING : SINKING;
    const isTooFast = !player.isOnGround && speed < fastest;
    this.#isDiving &&= isTooFast;
    return this.#isDiving ? BRAKE : undefined;
  }

  #climb(depth) {
    const { player } = this;
    // After a dive, the speed that is known may be far off
    if (this.#isDiving || system.currentTick - this.#climbedAt < CLIMB.pause) return;
    const speed = player.getVelocity().y;
    if (speed >= CLIMB.speed || depth >= CLIMB.room + speed || !isAgainstWall(player)) return;
    player.applyImpulse({ x: 0, y: CLIMB.speed - speed, z: 0 });
    this.#climbedAt = system.currentTick;
  }

  #drift(flow) {
    if (flow.x === 0 && flow.z === 0) return;
    const current = this.player.isOnGround ? CURRENT.onGround : CURRENT.afloat;
    this.player.applyImpulse({
      x: flow.x * current,
      y: 0,
      z: flow.z * current,
    });
  }

  leave() {
    allowJumping(this.player, true);
  }
}

const swimmers = new Map();
const isMovedOtherwise = (player) =>
  player.isFlying ||
  player.isGliding ||
  player.hasComponent(EntityComponentTypes.Riding);

/** The fluid at the feet, or above the slab or stair that they stand on. */
function findFluidAround({ dimension, location }) {
  const fluid = findFluid(dimension, location);
  if (fluid) return fluid;
  const above = findFluid(dimension, {
    ...location,
    y: location.y + STEP_HEIGHT,
  });
  return above && { ...above, depth: above.depth + STEP_HEIGHT };
}

function movePlayer(player, fluid) {
  updateBody(player, fluid);
  if (fluid?.settings.extinguishesFire) player.extinguishFire();
  let swimmer = swimmers.get(player.id);
  if (fluid && !isMovedOtherwise(player)) {
    if (!swimmer) swimmers.set(player.id, (swimmer = new Swimmer(player)));
    swimmer.move(fluid);
  } else if (swimmer) {
    swimmer.leave();
    swimmers.delete(player.id);
  }
}

system.runInterval(() => {
  for (const player of world.getAllPlayers()) {
    const fluid = findFluidAround(player);
    movePlayer(player, fluid);
    updateFog(player, fluid);
    updateEffectIcons(player, swimmers.has(player.id), EFFECTS, EFFECT_TICKS.inputIsLate);
  }
});

world.afterEvents.playerLeave.subscribe(({ playerId }) =>
  swimmers.delete(playerId),
);
world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
  if (initialSpawn) allowJumping(player, true);
});
