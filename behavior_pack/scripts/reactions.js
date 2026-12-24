// What happens where a fluid touches other blocks. The reactions are listed with the fluid, in
// fluids/, and README.md explains them. Here is only what needs code.
//
// A fluid never flows into a block that it reacts with, not even into one like a torch.
import { system } from "@minecraft/server";
import { fluids } from "./fluids.js";

/**
 * What `run` in a reaction can name. These get `{ fluid, other }`, the two blocks, after they
 * have changed. Without a change this comes again whenever something moves there.
 */
const ACTIONS = {};

/** By the type of the fluid, and then by that of the other block. The first one that fits is used. */
const reactions = new Map([...fluids.values()].map((fluid) => [fluid.id, sortByType(fluid.reactions)]));

function sortByType(list) {
  const byType = new Map();
  for (const reaction of list) {
    if (reaction.run && !ACTIONS[reaction.run]) console.error(`[shear] There is no action "${reaction.run}" in reactions.js`);
    for (const type of [reaction.touching].flat()) {
      if (!byType.has(type)) byType.set(type, []);
      byType.get(type).push(reaction);
    }
  }
  return byType;
}

/** The blocks that a fluid reacts with. */
export const getReactiveTypes = (fluidId) => reactions.get(fluidId);

function findReaction(fluidId, fluid, other) {
  if (!fluid?.isValid || !other?.isValid || fluid.typeId !== fluidId) return undefined;
  const height = other.y - fluid.y;
  const side = height === 0 ? "beside" : height > 0 ? "above" : "below";
  const hasStates = (states = {}) => Object.entries(states).every(([name, value]) => other.permutation.getState(name) === value);
  return reactions.get(fluidId).get(other.typeId)?.find(({ at, states }) => at.includes(side) && hasStates(states));
}

function apply({ otherBecomes, fluidBecomes, sound, run }, fluid, other) {
  if (otherBecomes) other.setType(otherBecomes);
  if (fluidBecomes) fluid.setType(fluidBecomes);
  if (sound) fluid.dimension.playSound(sound, (fluidBecomes ? fluid : other).center());
  ACTIONS[run]?.({ fluid, other });
}

/** Pairs of blocks whose reaction takes time. */
const waiting = new Set();

/** Lets a fluid react with its neighbour, if there is a reaction for them. */
export function react(fluidId, fluid, other) {
  const reaction = findReaction(fluidId, fluid, other);
  if (!reaction) return;
  if (!reaction.after) {
    apply(reaction, fluid, other);
    return;
  }
  const key = [fluid.dimension.id, fluid.x, fluid.y, fluid.z, other.x, other.y, other.z].join();
  if (waiting.has(key)) return;
  waiting.add(key);
  system.runTimeout(() => {
    waiting.delete(key);
    if (findReaction(fluidId, fluid, other) === reaction) apply(reaction, fluid, other);
  }, reaction.after);
}
