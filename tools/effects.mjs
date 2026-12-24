// The sounds and particles of a fluid. `scripts/effects.js` and `scripts/ambience.js` play them.
// The particles in here are those that have to know the fluid, as they only live inside it or end
// at its surface.
const TICKS_PER_SECOND = 20;

const PRESETS = {
  /** Vanilla water. The numbers are from the game (1.26). */
  water: {
    enter: { sound: "random.splash", pitch: [0.6, 1.4], volumePerSpeed: 0.2, particles: ["splash", "bubble"] },
    move: { sound: "random.swim", pitch: [0.6, 1.4], volumePerSpeed: 0.35, blocks: 1.67 },
    submerge: { sound: "ambient.underwater.enter" },
    emerge: { sound: "ambient.underwater.exit" },
    inside: { sound: "ambient.underwater.loop", seconds: 18 },
    insideAtTimes: { sound: "ambient.underwater.additions", seconds: 5 },
    surroundings: [{ at: "flowing", oneIn: 64, sound: "liquid.water", volume: [0.75, 1], pitch: [0.5, 1.5] }],
    motes: { color: "#9fc4dc", count: 40, size: 0.02 },
  },
  /** Vanilla lava, which is only heard and seen from outside. */
  lava: {
    surroundings: [
      { at: "surface", oneIn: 100, sound: "liquid.lavapop", volume: [0.4, 0.6], pitch: [0.9, 1.05], particles: ["minecraft:lava_particle"] },
      { at: "surface", oneIn: 200, sound: "liquid.lava", volume: [0.4, 0.6], pitch: [0.9, 1.05] },
    ],
  },
  nothing: {},
};

const isNumber = (value) => typeof value === "number" && value >= 0;
const isAboveZero = (value) => isNumber(value) && value > 0;
const isColor = (value) => /^#[0-9a-f]{6}$/i.test(value);
/** Instead of a colour, for all those that the fluid itself has. */
const FROM_PICTURE = "picture";
const isRange = (value) => isNumber(value) || (Array.isArray(value) && value.length === 2 && value.every(isNumber) && value[0] <= value[1]);
const isText = (value) => typeof value === "string" && value !== "";
const PLACES = ["surface", "flowing", "anywhere"];

/** What each setting has to be, and how to say it. */
const CHECKS = {
  sound: [isText, "the name of a sound"],
  volume: [isRange, "a number from 0, or two of them"],
  pitch: [isRange, "a number from 0, or two of them"],
  volumePerSpeed: [isAboveZero, "a number above 0"],
  particles: [(value) => Array.isArray(value) && value.every(isText), "a list of names"],
  blocks: [isAboveZero, "a number above 0"],
  seconds: [isAboveZero, "a number above 0"],
  at: [(value) => PLACES.includes(value), `one of ${PLACES.join(", ")}`],
  oneIn: [(value) => isNumber(value) && value >= 1, "a number from 1"],
  color: [isColor, 'a colour like "#256087"'],
  count: [isAboveZero, "a number above 0"],
  size: [isAboveZero, "a number above 0"],
};
const SOUND = ["sound", "volume", "pitch"];
/** The settings of each effect. Those after `needed` can be left out. */
const EFFECTS = {
  enter: { needed: [], allowed: [...SOUND, "volumePerSpeed", "particles"] },
  leave: { needed: [], allowed: [...SOUND, "volumePerSpeed", "particles"] },
  move: { needed: ["blocks"], allowed: [...SOUND, "volumePerSpeed", "particles"] },
  submerge: { needed: ["sound"], allowed: SOUND },
  emerge: { needed: ["sound"], allowed: SOUND },
  inside: { needed: ["sound", "seconds"], allowed: SOUND },
  insideAtTimes: { needed: ["sound", "seconds"], allowed: SOUND },
  surroundings: { needed: ["at", "oneIn"], allowed: [...SOUND, "particles"] },
  motes: { needed: ["color", "count", "size"], allowed: [] },
};

function checkEffect(name, effect) {
  const { needed, allowed } = EFFECTS[name];
  const missing = needed.filter((key) => !(key in effect));
  if (missing.length > 0) throw new Error(`"effects.${name}" needs ${missing.join(", ")}`);
  for (const [key, value] of Object.entries(effect)) {
    if (!needed.includes(key) && !allowed.includes(key)) throw new Error(`unknown setting effects.${name}.${key}`);
    const [isRight, wanted] = CHECKS[key];
    if (!isRight(value)) throw new Error(`"effects.${name}.${key}" has to be ${wanted}`);
  }
}

/** Fills in the set that `like` names. An effect that is `null` is left out. */
export function expandEffects(given) {
  const { like = "water", splashColor, ...own } = typeof given === "string" ? { like: given } : given;
  if (!PRESETS[like]) throw new Error(`there are no effects like "${like}", only ${Object.keys(PRESETS).join(", ")}`);
  if (splashColor !== undefined && splashColor !== FROM_PICTURE && !isColor(splashColor)) throw new Error('"effects.splashColor" has to be "picture" or look like "#256087"');
  const effects = Object.fromEntries(Object.entries({ ...PRESETS[like], ...own }).filter(([, effect]) => effect !== null));
  for (const [name, effect] of Object.entries(effects)) {
    if (!EFFECTS[name]) throw new Error(`unknown setting effects.${name}`);
    if (name === "surroundings" && !Array.isArray(effect)) throw new Error('"effects.surroundings" has to be a list');
    for (const entry of [effect].flat()) checkEffect(name, entry);
  }
  return { ...effects, splashColor };
}

const OWN_PARTICLES = ["splash", "bubble", "wisp"];
const toRange = (value = 1) => (Array.isArray(value) ? value : [value, value]);

/** What the scripts need of an effect, with nothing left to fill in. */
function toScriptEffect(id, { particles = [], seconds, volume, pitch, ...effect }) {
  return {
    ...effect,
    ...(effect.sound && { volume: toRange(volume), pitch: toRange(pitch) }),
    ...(seconds && { ticks: Math.round(seconds * TICKS_PER_SECOND) }),
    particles: particles.map((name) => (OWN_PARTICLES.includes(name) ? `${id}_${name}` : name)),
  };
}

/** The motes are up to the resource pack alone. */
export function toScriptEffects({ id, effects: { motes, splashColor, ...effects } }) {
  return Object.fromEntries(
    Object.entries(effects).map(([name, effect]) => [name, Array.isArray(effect) ? effect.map((entry) => toScriptEffect(id, entry)) : toScriptEffect(id, effect)]),
  );
}

const SHEET = "textures/particle/shear_fluid";
export const SHEET_SIZE = 32;
const CELL = 8;
const DROPS = [
  ["........", "...##...", "...##...", "..####..", "..####..", "...##...", "........", "........"],
  ["........", "........", "...##...", "..####..", "...##...", "........", "........", "........"],
  ["........", "..#.....", "..##....", "...##...", "....##..", ".....#..", "........", "........"],
  ["........", "........", "..##....", "..##....", ".....#..", "........", "........", "........"],
];
/** Four white drops in the first row, and white below that for the motes. */
export function paintSheet(x, y) {
  const isWhite = y >= CELL || DROPS[Math.floor(x / CELL)][y][x % CELL] === "#";
  return [255, 255, 255, isWhite ? 255 : 0];
}

const VANILLA_SHEET = { texture: "textures/particle/particles", size: 128, drops: [24, 8] };
const OWN_SHEET = { texture: SHEET, size: SHEET_SIZE, drops: [0, 0] };
const readColor = (hex) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
/** Particles want colours from 0 to 1. */
const toShares = (color) => color.map((value) => Number((value / 255).toFixed(3)));
const makeParticle = (identifier, texture, components) => ({
  format_version: "1.10.0",
  particle_effect: { description: { identifier, basic_render_parameters: { material: "particles_alpha", texture } }, components },
});
const makeBillboard = (size, uv) => ({ size: [size, size], facing_camera_mode: "lookat_xyz", uv });
/** From how wide the entity is, like in vanilla. */
const BURST = { "minecraft:emitter_rate_instant": { num_particles: "1 + 20 * variable.width" }, "minecraft:emitter_lifetime_once": { active_time: 0.05 } };

/** Gives each drop one of the colours. There are two stops for each, so that they do not mix. */
const makeRandomColor = (colors) => ({
  interpolant: "variable.particle_random_3",
  gradient: Object.fromEntries(
    colors.flatMap((color, index) => [index / colors.length, (index + 0.99) / colors.length].map((at) => [at.toFixed(3), [...toShares(color), 1]])),
  ),
});

/** Like the one in vanilla, but all drops come from one emitter. */
function makeSplash({ id, typicalColors, effects: { splashColor } }) {
  const { texture, size, drops } = splashColor ? OWN_SHEET : VANILLA_SHEET;
  return makeParticle(`${id}_splash`, texture, {
    ...BURST,
    "minecraft:emitter_shape_disc": {
      radius: "variable.width",
      offset: [0, 0.1, 0],
      direction: ["variable.direction.x", "variable.direction.y", "variable.direction.z"],
    },
    "minecraft:particle_initial_speed": -6,
    "minecraft:particle_lifetime_expression": { max_lifetime: "math.random(0.4, 2.0)" },
    "minecraft:particle_motion_dynamic": {
      linear_acceleration: [6, "30.0 + variable.particle_random_2 * 60.0 - variable.particle_age * 410.0", 6],
      linear_drag_coefficient: 20,
    },
    "minecraft:particle_motion_collision": { collision_drag: 10, coefficient_of_restitution: 0.1, collision_radius: 0.01 },
    "minecraft:particle_expire_if_not_in_blocks": ["minecraft:air"],
    "minecraft:particle_appearance_billboard": makeBillboard(0.2, {
      texture_width: size,
      texture_height: size,
      uv: [`${drops[0]} + math.round(variable.particle_random_1 * 3.0) * ${CELL}`, drops[1]],
      uv_size: [CELL, CELL],
    }),
    "minecraft:particle_appearance_tinting": {
      color: splashColor === FROM_PICTURE ? makeRandomColor(typicalColors) : [...toShares(readColor(splashColor ?? "#ffffff")), 1],
    },
    "minecraft:particle_appearance_lighting": {},
  });
}

/** The one of vanilla only lives in water. */
const makeBubble = ({ id }) =>
  makeParticle(`${id}_bubble`, VANILLA_SHEET.texture, {
    ...BURST,
    "minecraft:emitter_shape_disc": { radius: "variable.width", offset: [0, -0.3, 0], direction: ["variable.direction.x", "variable.direction.y - 0.1", "variable.direction.z"] },
    "minecraft:particle_initial_speed": "math.random(0.5, 2.0)",
    "minecraft:particle_lifetime_expression": { max_lifetime: "2 / ((math.random(0.0, 1.0) * 0.8 + 0.2) * 5)" },
    "minecraft:particle_motion_dynamic": { linear_acceleration: [0, 0.8, 0], linear_drag_coefficient: 5.25 },
    "minecraft:particle_expire_if_not_in_blocks": [id],
    "minecraft:particle_appearance_billboard": makeBillboard("(0.05 * variable.particle_random_1 + 0.1) * (variable.particle_random_2 * 0.9 + 0.2)", {
      texture_width: VANILLA_SHEET.size,
      texture_height: VANILLA_SHEET.size,
      uv: [0, 16],
      uv_size: [CELL, CELL],
    }),
    "minecraft:particle_appearance_lighting": {},
  });

/** Rises from the surface and gets smaller, in one of the lightest colours of the fluid. It glows. */
const makeWisp = ({ id, lightColors }) =>
  makeParticle(`${id}_wisp`, SHEET, {
    "minecraft:emitter_rate_instant": { num_particles: 1 },
    "minecraft:emitter_lifetime_once": { active_time: 0.05 },
    "minecraft:emitter_shape_box": { half_dimensions: [0.3, 0, 0.3], direction: ["math.random(-0.3, 0.3)", 1, "math.random(-0.3, 0.3)"] },
    "minecraft:particle_initial_speed": "math.random(0.3, 0.7)",
    "minecraft:particle_lifetime_expression": { max_lifetime: "math.random(1.5, 2.5)" },
    "minecraft:particle_motion_dynamic": {},
    "minecraft:particle_appearance_billboard": makeBillboard("(0.03 + variable.particle_random_1 * 0.04) * (1 - variable.particle_age / variable.particle_lifetime)", {
      texture_width: SHEET_SIZE,
      texture_height: SHEET_SIZE,
      uv: [2, CELL + 2],
      uv_size: [4, 4],
    }),
    "minecraft:particle_appearance_tinting": { color: makeRandomColor(lightColors) },
  });

const MOTE_SECONDS = 4;
/** In blocks to each side of the camera. */
const MOTE_REACH = 6;
/** They come from the entity that colours the view, see tools/veil.mjs, so only from inside the fluid. */
const makeMotes = ({ id, effects: { motes } }) =>
  makeParticle(`${id}_motes`, SHEET, {
    "minecraft:emitter_rate_steady": { spawn_rate: motes.count / MOTE_SECONDS, max_particles: motes.count },
    "minecraft:emitter_lifetime_looping": { active_time: MOTE_SECONDS },
    "minecraft:emitter_shape_box": { half_dimensions: [MOTE_REACH, MOTE_REACH, MOTE_REACH], direction: ["math.random(-1, 1)", "math.random(-1, 1)", "math.random(-1, 1)"] },
    "minecraft:particle_initial_speed": 0.1,
    "minecraft:particle_lifetime_expression": { max_lifetime: MOTE_SECONDS },
    "minecraft:particle_motion_dynamic": {},
    "minecraft:particle_expire_if_not_in_blocks": [id],
    "minecraft:particle_appearance_billboard": makeBillboard(motes.size, { texture_width: SHEET_SIZE, texture_height: SHEET_SIZE, uv: [2, CELL + 2], uv_size: [4, 4] }),
    // They come and go slowly
    "minecraft:particle_appearance_tinting": { color: [...toShares(readColor(motes.color)), "math.sin(180 * variable.particle_age / variable.particle_lifetime)"] },
  });

/** The files of one fluid. */
export function makeParticles(fluid) {
  const particles = { splash: makeSplash(fluid), bubble: makeBubble(fluid), wisp: makeWisp(fluid), ...(fluid.effects.motes && { motes: makeMotes(fluid) }) };
  return Object.fromEntries(Object.entries(particles).map(([name, particle]) => [`resource_pack/particles/fluids/${fluid.key}_${name}.json`, particle]));
}
export const SHEET_PATH = `resource_pack/${SHEET}.png`;
