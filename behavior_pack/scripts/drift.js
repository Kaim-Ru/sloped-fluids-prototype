// Moves mobs and items in the fluid like in water, and puts out their fire. The game treats the block as air, so every
// tick the difference between the motion in air and the one in water is added. This only works
// for what the server moves: players are in `swim.js`.
//
// All numbers were measured on a server (1.26.70), in blocks per tick.
import { EntityComponentTypes, system, world } from "@minecraft/server";
import { splash } from "./effects.js";
import { findFluid } from "./inside.js";

/** In water, speed is multiplied by this in every tick, in all directions. */
const WATER_DRAG = 0.8;
const AIR_DRAG = 0.98;
const GRAVITY = 0.08;
const SINKING = 0.005;
/** What keeps a mob afloat when it is deeper than this. */
const MOB_LIFT = 0.025;
const FLOAT_DEPTH = 0.4;

/** Sideways, the share of the speed that is taken away, and what the current adds. */
const ON_GROUND = { brake: 0.35, current: 0.056 };
const AFLOAT = { brake: 0.08, current: 0.012 };

const ITEM = { gravity: 0.04, drag: 0.97, lift: 0.0012, current: 0.014, brake: 0.02, depth: 0.1 };
/** Lifts items off the ground, where friction would hold them back. */
const ITEM_HOP = 0.02;

/** Everything is looked for once in this time, a part of it in every tick. */
const SEARCH_TICKS = 5;

const KINDS = { "minecraft:item": "item", "minecraft:xp_orb": "item", "minecraft:iron_golem": "sinking" };
/** What each type of entity does in water; `undefined` for those that are left alone. */
const kinds = new Map(Object.entries(KINDS));

function getKind(entity) {
  const { typeId } = entity;
  if (!kinds.has(typeId)) {
    // What hides the view in a fluid has to stay where it is, see `veil.js`. The game gives it
    // health and movement as well
    const isVeil = entity.matches({ families: ["shear_veil"] });
    const isMob = !isVeil && entity.hasComponent(EntityComponentTypes.Health) && entity.hasComponent(EntityComponentTypes.Movement);
    const sinks = entity.matches({ families: ["undead"] });
    kinds.set(typeId, isMob ? (sinks ? "sinking" : "floating") : undefined);
  }
  return kinds.get(typeId);
}

/** What has to be added to a speed so that the next one is as in water. */
const getLift = (speed, wanted) => wanted - (speed - GRAVITY) * AIR_DRAG;

function moveMob(mob, { depth, flow }, kind) {
  const speed = mob.getVelocity();
  const { isOnGround } = mob;
  const floats = kind === "floating" && depth > FLOAT_DEPTH;
  const { brake, current } = isOnGround ? ON_GROUND : AFLOAT;
  const wanted = speed.y * WATER_DRAG - SINKING + (floats ? MOB_LIFT : 0);
  const lift = isOnGround && !floats ? 0 : getLift(speed.y, wanted);
  mob.applyImpulse({ x: flow.x * current - speed.x * brake, y: lift, z: flow.z * current - speed.z * brake });
}

function moveItem(item, { depth, flow }) {
  const speed = item.getVelocity();
  const wanted = item.isOnGround ? ITEM_HOP : speed.y * ITEM.drag + ITEM.lift;
  // Unlike with mobs, the game slows down what is added here as well
  const lift = depth > ITEM.depth ? wanted / AIR_DRAG - speed.y + ITEM.gravity : 0;
  item.applyImpulse({ x: flow.x * ITEM.current - speed.x * ITEM.brake, y: lift, z: flow.z * ITEM.current - speed.z * ITEM.brake });
}

/** Moves an entity if it is in fluid, and tells whether it is. */
function moveEntity(entity, dimension, kind) {
  const fluid = findFluid(dimension, entity.location);
  if (!fluid) return false;
  if (fluid.settings.extinguishesFire) entity.extinguishFire();
  if (kind === "item") moveItem(entity, fluid);
  else moveMob(entity, fluid, kind);
  return true;
}

const DIMENSIONS = ["overworld", "nether", "the_end"];
/** Entities in fluid by their id. They are moved in every tick. */
const swimmers = new Map();
/** Entities that are still to be looked at. */
let waiting = [];
let partSize = 0;

function findEntities() {
  waiting = DIMENSIONS.flatMap((id) => {
    const dimension = world.getDimension(id);
    return dimension.getEntities({ excludeTypes: ["minecraft:player"] }).map((entity) => ({ entity, dimension }));
  });
  partSize = Math.ceil(waiting.length / SEARCH_TICKS);
}

function lookAt({ entity, dimension }, isNew = false) {
  if (!entity.isValid) return;
  const kind = getKind(entity);
  if (!kind) return;
  const isRiding = entity.hasComponent(EntityComponentTypes.Riding);
  if (swimmers.has(entity.id)) {
    if (isRiding) swimmers.delete(entity.id);
  } else if (!isRiding && moveEntity(entity, dimension, kind)) {
    swimmers.set(entity.id, { entity, dimension, kind });
    if (!isNew) splash(entity, findFluid(dimension, entity.location), entity.getAABB().extent.x * 2);
  }
}

// Waiting for the search, a new item would fall for some ticks
world.afterEvents.entitySpawn.subscribe(({ entity }) => {
  if (entity.isValid) lookAt({ entity, dimension: entity.dimension }, true);
});

system.runInterval(() => {
  for (const [id, { entity, dimension, kind }] of swimmers) {
    if (!entity.isValid || !moveEntity(entity, dimension, kind)) swimmers.delete(id);
  }
  if (system.currentTick % SEARCH_TICKS === 0) findEntities();
  waiting.splice(0, partSize).forEach((found) => lookAt(found));
});

// Falling into water does not hurt
world.beforeEvents.entityHurt.subscribe((event) => {
  const { damageSource, hurtEntity } = event;
  if (damageSource.cause === "fall" && findFluid(hurtEntity.dimension, hurtEntity.location)) event.cancel = true;
});
