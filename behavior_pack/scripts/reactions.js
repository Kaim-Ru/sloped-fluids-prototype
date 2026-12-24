// What happens where the fluid touches other blocks. To add a reaction, for example with the
// fluid of another addon, add an entry to `REACTIONS`. The first one that fits is used.
//
//   touching       The other block: a type, or a list of types
//   states         Only with these block states (optional)
//   at             Where the other block is, seen from the fluid: "beside", "above", "below"
//   after          Ticks until it happens, if they still touch by then (optional)
//   otherBecomes   What the other block turns into (optional)
//   fluidBecomes   What the fluid turns into (optional). "minecraft:air" uses it up
//   sound          Played there (optional)
//   run            Called with `{ fluid, other }`, the two blocks, after they have changed
//                  (optional). Without a change this comes again whenever something moves there
//
// The fluid never flows into a block that is listed here, not even into one like a torch.
import { system } from "@minecraft/server";
import { FLUID } from "./surface.js";

const LAVA = ["minecraft:lava", "minecraft:flowing_lava"];
const FIZZ = "random.fizz";
/**
 * Lava takes 30 ticks to flow on by a block. The fluid hears of it a little late, and lava that
 * runs dry would be gone by then.
 */
const LAVA_TICKS = 25;

const COLORS = [
  "white", "light_gray", "gray", "black", "brown", "red", "orange", "yellow",
  "lime", "green", "cyan", "light_blue", "blue", "purple", "magenta", "pink",
];

/** These are the reactions of vanilla water, as measured on a server (1.26.70). */
const REACTIONS = [
  { touching: LAVA, states: { liquid_depth: 0 }, at: ["beside", "below"], otherBecomes: "minecraft:obsidian", sound: FIZZ },
  { touching: LAVA, at: ["beside", "below"], otherBecomes: "minecraft:cobblestone", sound: FIZZ },
  { touching: LAVA, at: ["above"], after: LAVA_TICKS, fluidBecomes: "minecraft:stone", sound: FIZZ },
  ...COLORS.map((color) => ({
    touching: `minecraft:${color}_concrete_powder`,
    at: ["beside", "below"],
    otherBecomes: `minecraft:${color}_concrete`,
  })),
];

const reactionsByType = new Map();
for (const reaction of REACTIONS) {
  for (const type of [reaction.touching].flat()) {
    if (!reactionsByType.has(type)) reactionsByType.set(type, []);
    reactionsByType.get(type).push(reaction);
  }
}

export const isReactive = (typeId) => reactionsByType.has(typeId);

function findReaction(fluid, other) {
  if (!fluid?.isValid || !other?.isValid || fluid.typeId !== FLUID) return undefined;
  const height = other.y - fluid.y;
  const side = height === 0 ? "beside" : height > 0 ? "above" : "below";
  const hasStates = (states = {}) => Object.entries(states).every(([name, value]) => other.permutation.getState(name) === value);
  return reactionsByType.get(other.typeId)?.find(({ at, states }) => at.includes(side) && hasStates(states));
}

function apply({ otherBecomes, fluidBecomes, sound, run }, fluid, other) {
  if (otherBecomes) other.setType(otherBecomes);
  if (fluidBecomes) fluid.setType(fluidBecomes);
  if (sound) fluid.dimension.playSound(sound, (fluidBecomes ? fluid : other).center());
  run?.({ fluid, other });
}

/** Pairs of blocks whose reaction takes time. */
const waiting = new Set();

/** Lets two neighbours react, if there is a reaction for them. */
export function react(fluid, other) {
  const reaction = findReaction(fluid, other);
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
    if (findReaction(fluid, other) === reaction) apply(reaction, fluid, other);
  }, reaction.after);
}
