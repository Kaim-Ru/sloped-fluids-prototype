// What a fluid can do where it touches other blocks. A fluid lists its reactions itself, or uses
// one of these sets by its name.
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

const PRESETS = {
  /** The reactions of vanilla water, as measured on a server (1.26.70). */
  water: [
    { touching: LAVA, states: { liquid_depth: 0 }, at: ["beside", "below"], otherBecomes: "minecraft:obsidian", sound: FIZZ },
    { touching: LAVA, at: ["beside", "below"], otherBecomes: "minecraft:cobblestone", sound: FIZZ },
    { touching: LAVA, at: ["above"], after: LAVA_TICKS, fluidBecomes: "minecraft:stone", sound: FIZZ },
    ...COLORS.map((color) => ({
      touching: `minecraft:${color}_concrete_powder`,
      at: ["beside", "below"],
      otherBecomes: `minecraft:${color}_concrete`,
    })),
  ],
};

const PLACES = ["beside", "above", "below"];
const SETTINGS = ["touching", "states", "at", "after", "otherBecomes", "fluidBecomes", "sound", "run"];

function checkReaction(reaction) {
  const text = JSON.stringify(reaction);
  const unknown = Object.keys(reaction).filter((key) => !SETTINGS.includes(key));
  if (unknown.length > 0) throw new Error(`Unknown setting ${unknown.join(", ")} in the reaction ${text}`);
  if (!reaction.touching) throw new Error(`"touching" is missing in the reaction ${text}`);
  if (!Array.isArray(reaction.at) || reaction.at.length === 0 || !reaction.at.every((place) => PLACES.includes(place))) {
    throw new Error(`"at" has to be a list of ${PLACES.join(", ")} in the reaction ${text}`);
  }
  return reaction;
}

/** Puts the reactions of a set in place of its name. */
export function expandReactions(reactions) {
  return reactions.flatMap((entry) => {
    if (typeof entry !== "string") return checkReaction(entry);
    if (!PRESETS[entry]) throw new Error(`There is no set of reactions "${entry}", only ${Object.keys(PRESETS).join(", ")}`);
    return PRESETS[entry];
  });
}
