// The sounds and particles of players and others who get into a fluid, move in it and leave it.
// The settings are written by tools/effects.mjs.
import { MolangVariableMap, Player, system, world } from "@minecraft/server";
import { fluids } from "./fluids.js";

const PLAYER_WIDTH = 0.6;
/** Vanilla counts movement to the sides less. */
const SIDEWAYS_SHARE = 0.2;
const getSplashSpeed = ({ x, y, z }) => Math.sqrt((x * x + z * z) * SIDEWAYS_SHARE + y * y);
const pickFrom = ([least, most]) => least + Math.random() * (most - least);

/** `listener` is a player, or the dimension for everyone in it. */
export function playSound(listener, { sound, volume, pitch }, location, loudness = 1) {
  const options = { volume: pickFrom(volume) * loudness, pitch: pickFrom(pitch) };
  if (listener instanceof Player) listener.playSound(sound, { ...options, location });
  else listener.playSound(sound, location, options);
}

function describeMotion(velocity, width) {
  const variables = new MolangVariableMap();
  variables.setFloat("variable.width", width);
  variables.setVector3("variable.direction", velocity);
  return variables;
}

/** An effect that depends on how fast somebody is. */
function playMotion(effect, dimension, location, velocity, width) {
  if (!effect) return;
  const loudness = effect.volumePerSpeed ? Math.min(getSplashSpeed(velocity) * effect.volumePerSpeed, 1) : 1;
  if (effect.sound) playSound(dimension, effect, location, loudness);
  if (effect.particles.length === 0) return;
  const variables = describeMotion(velocity, width);
  for (const particle of effect.particles) dimension.spawnParticle(particle, location, variables);
}

/** To be called when something gets into a fluid, as `findFluid` gives it. */
export function splash(entity, { settings, depth }, width = PLAYER_WIDTH) {
  const { x, y, z } = entity.location;
  playMotion(settings.effects.enter, entity.dimension, { x, y: y + depth, z }, entity.getVelocity(), width);
}

/** By player, the fluid that the body is in, where that was, and how far it moved since the last sound. */
const bodies = new Map();

function moveOn(player, body) {
  const { location } = player;
  const { move } = body.settings.effects;
  body.moved += Math.hypot(location.x - body.location.x, location.z - body.location.z);
  body.location = location;
  if (!move || body.moved < move.blocks) return;
  body.moved %= move.blocks;
  playMotion(move, player.dimension, location, player.getVelocity(), PLAYER_WIDTH);
}

/** To be called in every tick, with the fluid at the feet if there is one. */
export function updateBody(player, fluid) {
  const isKnown = bodies.has(player.id);
  const body = bodies.get(player.id);
  if (body && body.settings === fluid?.settings) {
    moveOn(player, body);
    return;
  }
  if (body && !fluid) playMotion(body.settings.effects.leave, player.dimension, player.location, player.getVelocity(), PLAYER_WIDTH);
  // Somebody who joins the world has been in there before
  if (fluid && isKnown) splash(player, fluid);
  bodies.set(player.id, fluid && { settings: fluid.settings, location: player.location, moved: 0 });
}

/** By player, the fluid that the head is in and when its sound has to start again. */
const heads = new Map();

const stopSound = (player, sound) => player.runCommand(`stopsound @s ${sound}`);

function changeHead(player, head, fluidId) {
  const [old, current] = [head.fluidId, fluidId].map((id) => fluids.get(id)?.effects);
  if (old?.inside) stopSound(player, old.inside.sound);
  if (current?.submerge) playSound(player, current.submerge, player.location);
  else if (!current && old?.emerge) playSound(player, old.emerge, player.location);
  head.fluidId = fluidId;
  head.restartsAt = system.currentTick;
}

/** To be called in every tick, with the fluid that the head is in if there is one. */
export function updateHead(player, fluidId) {
  let head = heads.get(player.id);
  if (!head) heads.set(player.id, (head = { fluidId: undefined, restartsAt: 0 }));
  if (head.fluidId !== fluidId) changeHead(player, head, fluidId);
  if (!fluidId) return;
  const { inside, insideAtTimes } = fluids.get(fluidId).effects;
  if (inside && system.currentTick >= head.restartsAt) {
    playSound(player, inside, player.location);
    head.restartsAt = system.currentTick + inside.ticks;
  }
  if (insideAtTimes && Math.random() * insideAtTimes.ticks < 1) playSound(player, insideAtTimes, player.location);
}

world.afterEvents.playerLeave.subscribe(({ playerId }) => {
  bodies.delete(playerId);
  heads.delete(playerId);
});
