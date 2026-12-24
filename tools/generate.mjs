// node tools/generate.mjs
// Writes the models, the culling rules and the shape table that all fluids share, and the block,
// the textures, the fogs and the bucket of every fluid in fluids/.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { findClearShapes, getClearTextures, makeClearBlock, makeClearGeometry, toShapeKey } from "./clear-sample.mjs";
import { SHEET_PATH, SHEET_SIZE, makeParticles, paintSheet, toScriptEffects } from "./effects.mjs";
import { LANGUAGES, readFluids } from "./fluids.mjs";
import { CLEAR_SLANT_NAMES, SLANT_NAMES, getClearSlant, getFlowingSlant } from "./fluid-textures.mjs";
import { makePng } from "./png.mjs";
import { SHARED_VEIL, VEIL_PICTURE_SIZE, makeVeil, makeVeilPainter } from "./veil.mjs";
import { STRETCH } from "./shape.mjs";
import { SAMPLES, SHARE_SAMPLES } from "../behavior_pack/scripts/clear-scene.js";
import { getLowest, makeSharedCullings, makeSharedMaterials, makeShareSample, placeAt, shareModels, turnMaterials } from "./shared-models.mjs";
import { COVERED, FALLING_STEPS, SOURCE_STEPS, getCornerSteps } from "../behavior_pack/scripts/heights.js";

const ROOT = join(import.meta.dirname, "..");
const VALUES_PER_STATE = 16;
const LEVELS = 9;
const QUARTER_TURNS = [0, 1, 2, 3];
const CLEAR_CULLING = "shear:clear";

const turnCorners = (corners, turns) => corners.map((_, index) => corners[(index + turns) % 4]);

/** The same shape for all four turns: the one that falls towards the north. */
function toCanonical(corners) {
  const northness = ([nw, ne, se, sw]) => se + sw - nw - ne;
  return QUARTER_TURNS.map((turns) => turnCorners(corners, turns))
    .sort((a, b) => northness(b) - northness(a) || a.join().localeCompare(b.join()))[0];
}

const CELL_KINDS = [-1, 0, ...Array.from({ length: FALLING_STEPS }, (_, index) => index + 1)];
const ALL_LEVELS = Array.from({ length: LEVELS }, (_, level) => level);

/** A cell is shown at most one step below or above its neighbours, and falling counts like a source. */
function canBeNeighbors(a, b) {
  return a <= 0 || b <= 0 || Math.abs(Math.min(a, SOURCE_STEPS) - Math.min(b, SOURCE_STEPS)) <= 1;
}

/** Everything the corner between a cell and two of its neighbours can come out as. */
function findCornerValues(own, sideA, sideB) {
  const diagonals = CELL_KINDS.filter((cell) => canBeNeighbors(cell, sideA) && canBeNeighbors(cell, sideB));
  const cells = { "0,0": own, "0,-1": sideA, "-1,0": sideB };
  return [...new Set(diagonals.map((diagonal) => getCornerSteps((dx, dz) => cells[`${dx},${dz}`] ?? (dx === -1 && dz === -1 ? diagonal : 0))[0]))];
}

/**
 * Every shape that the fluid can be shown with, and the levels it occurs at. None may be
 * left out: a cell with other corners than its neighbours leaves a hole in the surface.
 */
function findShapes() {
  const shapes = new Map();
  const add = (corners, level) => {
    const key = toCanonical(corners).join();
    shapes.set(key, (shapes.get(key) ?? new Set()).add(level));
  };
  // The first one is what a newly placed source looks like
  add(Array(4).fill(SOURCE_STEPS), 0);
  for (const level of ALL_LEVELS) {
    add(Array(4).fill(COVERED), level);
  }
  for (let own = 1; own <= SOURCE_STEPS; own++) {
    // Falling fluid is as high as a source when what was above it has just gone
    const levels = own === SOURCE_STEPS ? [0, LEVELS - 1] : [SOURCE_STEPS - own];
    const sides = CELL_KINDS.filter((cell) => canBeNeighbors(own, cell));
    const values = new Map(sides.flatMap((a) => sides.map((b) => [`${a},${b}`, findCornerValues(own, a, b)])));
    for (const north of sides) for (const east of sides) for (const south of sides) for (const west of sides) {
      for (const nw of values.get(`${north},${west}`)) for (const ne of values.get(`${north},${east}`)) {
        for (const se of values.get(`${south},${east}`)) for (const sw of values.get(`${south},${west}`)) {
          for (const level of levels) add([nw, ne, se, sw], level);
        }
      }
    }
  }
  const found = [...shapes].map(([key, levels]) => {
    const corners = key.split(",").map(Number);
    return { corners, lowest: getLowest(corners), levels: [...levels].sort((a, b) => a - b) };
  });
  // Together by height, those of a source first, as the block starts with the first look
  return found.sort((a, b) => b.lowest === a.lowest ? 0 : (b.lowest === SOURCE_STEPS) - (a.lowest === SOURCE_STEPS) || b.lowest - a.lowest);
}

/** Numbers the pairs of shape and level. Those of one shape share all but the lowest state, as do those of one height. */
function numberLooks(shapes) {
  let next = 0;
  for (const [index, shape] of shapes.entries()) {
    const isNewHeight = shape.lowest !== shapes[index - 1]?.lowest;
    if (isNewHeight || (next % VALUES_PER_STATE) + shape.levels.length > VALUES_PER_STATE) {
      next = Math.ceil(next / VALUES_PER_STATE) * VALUES_PER_STATE;
    }
    shape.firstLook = next;
    next += shape.levels.length;
  }
  return next;
}

/** The two higher states of a look. */
const splitLook = (look) => [Math.floor(look / VALUES_PER_STATE ** 2), Math.floor(look / VALUES_PER_STATE) % VALUES_PER_STATE];
const isLookFrom = (look) => {
  const [high, middle] = splitLook(look);
  return `(q.block_state('shear:look_high') > ${high} || (q.block_state('shear:look_high') == ${high} && q.block_state('shear:look_middle') >= ${middle}))`;
};

/** Where the looks of every height start and end; the last ones have no end. */
function findHeights(shapes) {
  const starts = shapes.filter(({ lowest }, index) => lowest !== shapes[index - 1]?.lowest);
  return starts.map(({ lowest, firstLook }, index) => ({ lowest, start: firstLook, end: starts[index + 1]?.firstLook }));
}

const toKey = (id) => id.replace(":", "_");

const round = (value) => (typeof value === "number" ? Number(value.toFixed(6)) : value);

function write(path, data, indent = 1) {
  mkdirSync(dirname(join(ROOT, path)), { recursive: true });
  writeFileSync(join(ROOT, path), typeof data === "string" || Buffer.isBuffer(data) ? data : `${JSON.stringify(data, (_, value) => round(value), indent)}\n`);
}

function makeManifest(name, uuid, modules, dependencies) {
  const version = [1, 0, 0];
  return {
    format_version: 2,
    header: { name, description: "Water surface made by shearing cubes", uuid, version, min_engine_version: [1, 26, 60] },
    modules: modules.map((module) => ({ ...module, version })),
    dependencies,
  };
}

/** Nobody can aim at the fluid, like at water, so it needs no box to select it at any height. */
function placeFluidAt(lowest, turn) {
  const { "minecraft:selection_box": _, ...components } = placeAt(lowest, turn);
  return components;
}

function makeBlock({ id, key, light, textures, isOpaque }, shapes, lookCount, geometries) {
  // Blended faces are drawn in an order that changes with the camera. What nobody can see through can do without
  const materials = makeSharedMaterials(textures, { prefix: `${key}_`, renderMethod: isOpaque ? "alpha_test" : "blend", slants: isOpaque ? SLANT_NAMES : CLEAR_SLANT_NAMES });
  const countTo = (length) => Array.from({ length }, (_, index) => index);
  return {
    format_version: "1.26.60",
    "minecraft:block": {
      description: {
        identifier: id,
        menu_category: { category: "nature" },
        states: {
          "shear:look_high": countTo(Math.ceil(lookCount / VALUES_PER_STATE ** 2)),
          "shear:look_middle": countTo(VALUES_PER_STATE),
          "shear:look_low": countTo(VALUES_PER_STATE),
          "shear:turn": QUARTER_TURNS,
        },
      },
      components: {
        "minecraft:geometry": geometries[0],
        "minecraft:material_instances": materials(false),
        "minecraft:collision_box": false,
        "minecraft:light_dampening": 0,
        ...(light > 0 && { "minecraft:light_emission": light }),
        "minecraft:selection_box": false,
        "minecraft:destructible_by_mining": false,
        "minecraft:destructible_by_explosion": { explosion_resistance: 100 },
        "minecraft:loot": "loot_tables/empty.json",
        "minecraft:replaceable": {},
        "minecraft:movable": { movement_type: "popped" },
        "minecraft:precipitation_interactions": { precipitation_behavior: "obstruct_rain" },
        "minecraft:liquid_detection": { detection_rules: [{ liquid_type: "water", can_contain_liquid: false, on_liquid_touches: "blocking" }] },
        "shear:flow": { fluid: id },
        ...placeFluidAt(shapes[0].lowest, 0),
      },
      permutations: [
        ...shapes.map(({ firstLook, levels }, index) => ({
          condition: [
            ...splitLook(firstLook).map((value, place) => `q.block_state('shear:look_${["high", "middle"][place]}') == ${value}`),
            `q.block_state('shear:look_low') >= ${firstLook % VALUES_PER_STATE}`,
            `q.block_state('shear:look_low') < ${(firstLook % VALUES_PER_STATE) + levels.length}`,
          ].join(" && "),
          components: { "minecraft:geometry": geometries[index] },
        })),
        ...findHeights(shapes).flatMap(({ lowest, start, end }) => QUARTER_TURNS.map((turn) => ({
          condition: [`q.block_state('shear:turn') == ${turn}`, isLookFrom(start), ...(end ? [`!${isLookFrom(end)}`] : [])].join(" && "),
          components: placeFluidAt(lowest, turn),
        }))),
        turnMaterials(materials),
      ],
    },
  };
}

const makeCulling = (identifier, rules) => ({
  format_version: "1.21.80",
  "minecraft:block_culling_rules": { description: { identifier }, rules },
});
const hideSides = ["north", "south", "west", "east"].map((side) => ({ direction: side, condition: "same_block", geometry_part: { bone: side } }));

const isWave = (x, y, length) => (y + Math.round(2 * Math.sin((x * Math.PI) / 8)) + 32) % 8 < length;
const paintStill = (x, y) => (isWave(x, y, 1) ? [70, 146, 210] : [48, 118, 190]);
/** Streaks that move by one pixel per frame towards the top of the picture. */
const paintFlow = (x, y, frame) => {
  const row = (y + frame) % 16;
  if ((x * 5 + Math.floor(x / 3) * 7) % 16 === row || (x * 5 + Math.floor(x / 3) * 7 + 1) % 16 === row) return [120, 190, 232];
  return x % 5 === 0 ? [58, 130, 200] : [48, 118, 190];
};

/** The shape of vanilla's water bucket. The digits are the fluid, from dark to light. */
const BUCKET_PIXELS = [
  "................",
  ".....######.....",
  "...##rrRRRR##...",
  "..#r12433221r#..",
  "..#1455435341#..",
  "..###134431###..",
  "..#LM######Dm#..",
  "..#LLLLMMmDDm#..",
  "..#LLWLMMmDDM#..",
  "..#MLWLMMmDDM#..",
  "..#DLWLMMmDDm#..",
  "...#LLLMMmDm#...",
  "...#MLLMmmDm#...",
  "....#MLMmDm#....",
  ".....######.....",
  "................",
];
const BUCKET_COLORS = {
  "#": [53, 53, 53, 255],
  ".": [0, 0, 0, 0],
  D: [114, 114, 114, 255],
  L: [216, 216, 216, 255],
  M: [168, 168, 168, 255],
  R: [152, 152, 152, 255],
  W: [255, 255, 255, 255],
  m: [150, 150, 150, 255],
  r: [120, 120, 120, 255],
};
const paintBucket = ({ bucketColors, bucketPicture }) => bucketPicture?.getColor ?? ((x, y) => {
  const pixel = BUCKET_PIXELS[y][x];
  return BUCKET_COLORS[pixel] ?? bucketColors[pixel - 1];
});

/** The game places the block. What happens to the bucket is in scripts/bucket.js. */
const makeBucket = ({ id, bucket }) => ({
  format_version: "1.21.90",
  "minecraft:item": {
    description: { identifier: bucket, menu_category: { category: "equipment" } },
    components: {
      "minecraft:icon": { textures: { default: toKey(bucket) } },
      "minecraft:display_name": { value: `item.${bucket}.name` },
      "minecraft:max_stack_size": 1,
      "minecraft:block_placer": { block: id },
    },
  },
});

const readColor = (hex) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));

/** The block counts as air, so it is the fog of air. For `leaving`, see scripts/fog.js. */
function makeFogs({ id, fog: { color, start, end } }) {
  const fogs = {
    inside: { fog_start: start, fog_end: end },
    leaving: { fog_start: 1500, fog_end: 1500 },
  };
  return Object.entries(fogs).map(([name, settings]) => {
    const fog = { fog_color: color, ...settings, render_distance_type: "fixed" };
    return {
      name,
      data: {
        format_version: "1.16.100",
        "minecraft:fog_settings": { description: { identifier: `${id}_${name}` }, distance: { air: fog, weather: fog } },
      },
    };
  });
}

/** A kind of sound for blocks, like "stone", that is never heard. */
const SILENT = "shear_silent";
const SILENT_SOUNDS = {
  events: Object.fromEntries(["default", "step", "jump", "land", "fall", "hit", "break", "place"].map((event) => [event, ""])),
  volume: 0,
  pitch: 1,
};

/** What the scripts have to know about a fluid. */
const toScriptSettings = (fluid) => {
  const { id, bucket, flow, extinguishesFire, reactions } = fluid;
  return { id, bucket, ...flow, extinguishesFire, reactions, effects: toScriptEffects(fluid) };
};

const TICKS_PER_FRAME = 2;
const fluids = readFluids(join(ROOT, "fluids"));
const clearTextures = getClearTextures(paintFlow, paintStill);
/** Every texture of a block with its file. */
const textures = [
  ...clearTextures.map((texture) => ({ ...texture, file: `shear_clear_${texture.name}`, folder: "textures/blocks", ticksPerFrame: TICKS_PER_FRAME })),
  ...fluids.flatMap(({ key, ticksPerFrame, stillTicksPerFrame, textures }) => textures.map((texture) => ({
    ...texture,
    file: `${key}_${texture.name}`,
    folder: `textures/fluids/${key}`,
    ticksPerFrame: texture.isStill ? stillTicksPerFrame : ticksPerFrame,
  }))),
];

const shapes = findShapes();
const lookCount = numberLooks(shapes);
/** What can be seen through and what cannot differ in their sides. */
const [clearModels, opaqueModels] = [false, true].map((isOpaque) => shareModels(isOpaque ? "opaque_fluid" : "fluid", shapes, { getSlant: isOpaque ? getFlowingSlant : getClearSlant, isOpaque }));
console.log(`${shapes.length} shapes, ${lookCount} looks, ${clearModels.geometries.length} models`);
const RESOURCE_UUID = "5d1c3a5e-0f0b-4f55-9a51-6c1f0f5e7a02";
write("behavior_pack/manifest.json", makeManifest("Sheared Fluid Test", "5d1c3a5e-0f0b-4f55-9a51-6c1f0f5e7a01", [
  { type: "data", uuid: "5d1c3a5e-0f0b-4f55-9a51-6c1f0f5e7a03" },
  { type: "script", language: "javascript", entry: "scripts/main.js", uuid: "5d1c3a5e-0f0b-4f55-9a51-6c1f0f5e7a04" },
], [{ module_name: "@minecraft/server", version: "2.12.0" }, { uuid: RESOURCE_UUID, version: [1, 0, 0] }]));
write("resource_pack/manifest.json", makeManifest("Sheared Fluid Test Resources", RESOURCE_UUID, [
  { type: "resources", uuid: "5d1c3a5e-0f0b-4f55-9a51-6c1f0f5e7a05" },
], undefined));
// Or what belongs to a fluid that is no longer there would stay
for (const folder of ["behavior_pack/blocks/fluids", "behavior_pack/items/fluids", "behavior_pack/entities/fluids", "resource_pack/entity/fluids", "resource_pack/models/entity/fluids", "resource_pack/textures/entity/fluids", "resource_pack/fogs/fluids", "resource_pack/particles/fluids", "resource_pack/animation_controllers/fluids", "resource_pack/textures/fluids", "resource_pack/textures/items/fluids"]) {
  rmSync(join(ROOT, folder), { recursive: true, force: true });
}
for (const fluid of fluids) {
  const { key, bucket, bucketPicture } = fluid;
  write(`behavior_pack/blocks/fluids/${key}.json`, makeBlock(fluid, shapes, lookCount, (fluid.isOpaque ? opaqueModels : clearModels).components));
  write(`behavior_pack/items/fluids/${toKey(bucket)}.json`, makeBucket(fluid));
  write(`resource_pack/textures/items/fluids/${toKey(bucket)}.png`, makePng(1, paintBucket(fluid), bucketPicture?.size));
  for (const [path, data] of Object.entries(makeVeil(fluid))) write(path, data);
  write(`resource_pack/textures/entity/fluids/${key}_veil.png`, makePng(1, makeVeilPainter(readColor(fluid.fog.color), fluid.veil), VEIL_PICTURE_SIZE));
  for (const [path, data] of Object.entries(makeParticles(fluid))) write(path, data);
  for (const { name, data } of makeFogs(fluid)) write(`resource_pack/fogs/fluids/${key}_${name}.json`, data);
}
for (const [path, data] of Object.entries(SHARED_VEIL)) write(path, data);
write(SHEET_PATH, makePng(1, paintSheet, SHEET_SIZE));
// Nobody hears steps in a fluid
write("resource_pack/blocks.json", { format_version: [1, 1, 0], ...Object.fromEntries(fluids.map(({ id }) => [id, { sound: SILENT }])) }, 2);
write("resource_pack/sounds.json", { block_sounds: { [SILENT]: SILENT_SOUNDS }, interactive_sounds: { block_sounds: { [SILENT]: SILENT_SOUNDS } } }, 2);
// The dust of running, from the game. It takes the fluids for air, so the dust has to end in them
for (const name of ["block_destruct", "block_slide"]) {
  const path = `resource_pack/particles/${name}.json`;
  const particle = JSON.parse(readFileSync(join(ROOT, path), "utf8"));
  particle.particle_effect.components["minecraft:particle_expire_if_in_blocks"] = fluids.map(({ id }) => id);
  write(path, particle, 2);
}
write("behavior_pack/scripts/fluid-settings.js", `// Written by tools/generate.mjs from the files in fluids/\nexport const FLUID_SETTINGS = ${JSON.stringify(fluids.map(toScriptSettings), null, 2)};\n`);
write("behavior_pack/loot_tables/empty.json", { pools: [] });
write("behavior_pack/scripts/shapes.js", `// Written by tools/generate.mjs: the corners, the levels and the number of the first of them\nexport const SHAPES = [\n${shapes.map((shape) => JSON.stringify([shape.corners, shape.levels, shape.firstLook])).join(",\n")}\n];\n`);
write("resource_pack/models/blocks/fluid.geo.json", { format_version: "1.21.0", "minecraft:geometry": clearModels.geometries }, 0);
write("resource_pack/models/blocks/opaque_fluid.geo.json", { format_version: "1.21.0", "minecraft:geometry": opaqueModels.geometries }, 0);
write("resource_pack/block_culling/clear_sample.json", makeCulling(CLEAR_CULLING, hideSides));
for (const { identifier, rules } of makeSharedCullings()) {
  write(`resource_pack/block_culling/${identifier.replace("shear:", "")}.json`, makeCulling(identifier, rules));
}
write("resource_pack/textures/terrain_texture.json", { resource_pack_name: "shear", texture_name: "atlas.terrain", texture_data: Object.fromEntries(textures.map(({ file, folder }) => [file, { textures: `${folder}/${file}` }])) });
write("resource_pack/textures/flipbook_textures.json", textures.filter(({ frames }) => frames > 1).map(({ file, folder, ticksPerFrame }) => ({ flipbook_texture: `${folder}/${file}`, atlas_tile: file, ticks_per_frame: ticksPerFrame })));
const bucketIcons = fluids.map(({ bucket }) => [toKey(bucket), { textures: `textures/items/fluids/${toKey(bucket)}` }]);
write("resource_pack/textures/item_texture.json", { resource_pack_name: "shear", texture_name: "atlas.items", texture_data: Object.fromEntries(bucketIcons) });
for (const language of LANGUAGES) {
  const lines = fluids.flatMap(({ id, bucket, names, bucketNames }) => [`tile.${id}.name=${names[language]}`, `item.${bucket}.name=${bucketNames[language]}`]);
  write(`resource_pack/texts/${language}.lang`, `${lines.join("\n")}\n`);
}
write("resource_pack/texts/languages.json", LANGUAGES);

const clearShapes = findClearShapes(toCanonical);
console.log(`${clearShapes.length} shapes in the translucent sample`);
for (const sample of SAMPLES) {
  write(`behavior_pack/blocks/clear_${sample.way}.json`, makeClearBlock(sample, clearShapes, clearTextures, { culling: CLEAR_CULLING, stretch: STRETCH }));
}
write("behavior_pack/scripts/clear-shapes.js", `// Written by tools/generate.mjs: the corners of every model, and whether it is above more water, of the translucent sample\nexport const CLEAR_SHAPES = ${JSON.stringify(clearShapes.map(toShapeKey), null, 2)};\n`);
write("resource_pack/models/blocks/clear_sample.geo.json", { format_version: "1.21.0", "minecraft:geometry": SAMPLES.flatMap(({ way }) => makeClearGeometry(way, clearShapes)) });
const shareSamples = SHARE_SAMPLES.filter(({ isShared }) => isShared).map((sample) => {
  const result = makeShareSample(sample, clearShapes, clearTextures);
  write(`behavior_pack/blocks/${sample.way}.json`, result.block);
  return result;
});
write("resource_pack/models/blocks/share_sample.geo.json", { format_version: "1.21.0", "minecraft:geometry": shareSamples.flatMap(({ geometries }) => geometries) });
for (const { file, folder, paint, frames, size } of textures) {
  write(`resource_pack/${folder}/${file}.png`, makePng(frames, paint, size));
}
