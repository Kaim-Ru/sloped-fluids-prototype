// node tools/generate.mjs
// Writes the models, the block, the culling rules and the shape table of both packs.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { deflateSync, crc32 } from "node:zlib";
import { findClearShapes, getClearTextures, makeClearBlock, makeClearGeometry, toShapeKey } from "./clear-sample.mjs";
import { STRETCH } from "./shape.mjs";
import { SAMPLES, SHARE_SAMPLES } from "../behavior_pack/scripts/clear-scene.js";
import { getLowest, makeSharedCullings, makeSharedMaterials, makeShareSample, placeAt, shareModels, turnMaterials } from "./shared-models.mjs";
import { COVERED, FALLING_STEPS, SOURCE_STEPS, getCornerSteps } from "../behavior_pack/scripts/heights.js";

const ROOT = join(import.meta.dirname, "..");
const VALUES_PER_STATE = 16;
const LEVELS = 9;
const QUARTER_TURNS = [0, 1, 2, 3];
const BLOCK = "shear:fluid";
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

function makeBlock(shapes, lookCount, geometries, textures) {
  const materials = makeSharedMaterials(textures);
  const countTo = (length) => Array.from({ length }, (_, index) => index);
  return {
    format_version: "1.26.60",
    "minecraft:block": {
      description: {
        identifier: BLOCK,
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
        "minecraft:selection_box": false,
        "minecraft:destructible_by_mining": false,
        "minecraft:destructible_by_explosion": { explosion_resistance: 100 },
        "minecraft:loot": "loot_tables/empty.json",
        "minecraft:replaceable": {},
        "minecraft:movable": { movement_type: "popped" },
        "minecraft:precipitation_interactions": { precipitation_behavior: "obstruct_rain" },
        "minecraft:liquid_detection": { detection_rules: [{ liquid_type: "water", can_contain_liquid: false, on_liquid_touches: "blocking" }] },
        "shear:flow": {},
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

/** Square frames below each other. */
function makeTexture(frames, paint, size = 16) {
  const hasAlpha = paint(0, 0, 0).length === 4;
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const [length, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
    length.writeUInt32BE(data.length);
    sum.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, sum]);
  };
  const header = Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 8, hasAlpha ? 6 : 2, 0, 0, 0]);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size * frames, 4);
  const rows = Array.from({ length: size * frames }, (_, y) => [0, ...Array.from({ length: size }, (_, x) => paint(x, y % size, Math.floor(y / size))).flat()]);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header), chunk("IDAT", deflateSync(Buffer.from(rows.flat()))), chunk("IEND", Buffer.alloc(0)),
  ]);
}

const TICKS_PER_FRAME = 2;
const textures = getClearTextures(paintFlow, paintStill).map((texture) => ({ ...texture, file: `shear_clear_${texture.name}` }));

const shapes = findShapes();
const lookCount = numberLooks(shapes);
const { geometries, components: geometryComponents } = shareModels("fluid", shapes);
console.log(`${shapes.length} shapes, ${lookCount} looks, ${geometries.length} models`);
const RESOURCE_UUID = "5d1c3a5e-0f0b-4f55-9a51-6c1f0f5e7a02";
write("behavior_pack/manifest.json", makeManifest("Sheared Fluid Test", "5d1c3a5e-0f0b-4f55-9a51-6c1f0f5e7a01", [
  { type: "data", uuid: "5d1c3a5e-0f0b-4f55-9a51-6c1f0f5e7a03" },
  { type: "script", language: "javascript", entry: "scripts/main.js", uuid: "5d1c3a5e-0f0b-4f55-9a51-6c1f0f5e7a04" },
], [{ module_name: "@minecraft/server", version: "2.12.0" }, { uuid: RESOURCE_UUID, version: [1, 0, 0] }]));
write("resource_pack/manifest.json", makeManifest("Sheared Fluid Test Resources", RESOURCE_UUID, [
  { type: "resources", uuid: "5d1c3a5e-0f0b-4f55-9a51-6c1f0f5e7a05" },
], undefined));
write("behavior_pack/blocks/fluid.json", makeBlock(shapes, lookCount, geometryComponents, textures));
write("behavior_pack/loot_tables/empty.json", { pools: [] });
write("behavior_pack/scripts/shapes.js", `// Written by tools/generate.mjs: the corners, the levels and the number of the first of them\nexport const SHAPES = [\n${shapes.map((shape) => JSON.stringify([shape.corners, shape.levels, shape.firstLook])).join(",\n")}\n];\n`);
write("resource_pack/models/blocks/fluid.geo.json", { format_version: "1.21.0", "minecraft:geometry": geometries }, 0);
write("resource_pack/block_culling/clear_sample.json", makeCulling(CLEAR_CULLING, hideSides));
for (const { identifier, rules } of makeSharedCullings()) {
  write(`resource_pack/block_culling/${identifier.replace("shear:", "")}.json`, makeCulling(identifier, rules));
}
// The colour is that of vanilla's water in plains at 55% brightness, and the fog is thicker. The block counts
// as air, so it is the fog of air. The game brings that in slowly, so there are extreme fogs
// to put on for a moment, see scripts/fog.js. The game does not accept a fog_end below 0
const fogs = {
  inside_fluid: { fog_start: 0.4, fog_end: 15 },
  // Black, as the colour of the sky fades just as slowly and would dazzle
  entering_fluid: { fog_start: -5000, fog_end: 15, fog_color: "#000000" },
  leaving_fluid: { fog_start: 1500, fog_end: 1500 },
  leaving_fluid_soon: { fog_start: 6000, fog_end: 6000 },
};
for (const [name, settings] of Object.entries(fogs)) {
  const fog = { fog_color: "#256087", ...settings, render_distance_type: "fixed" };
  write(`resource_pack/fogs/${name}.json`, {
    format_version: "1.16.100",
    "minecraft:fog_settings": {
      description: { identifier: `shear:${name}` },
      distance: { air: fog, weather: fog },
    },
  });
}
write("resource_pack/textures/terrain_texture.json", { resource_pack_name: "shear", texture_name: "atlas.terrain", texture_data: Object.fromEntries(textures.map(({ file }) => [file, { textures: `textures/blocks/${file}` }])) });
write("resource_pack/textures/flipbook_textures.json", textures.filter(({ frames }) => frames > 1).map(({ file }) => ({ flipbook_texture: `textures/blocks/${file}`, atlas_tile: file, ticks_per_frame: TICKS_PER_FRAME })));
write("resource_pack/texts/en_US.lang", `tile.${BLOCK}.name=Sheared Fluid\n`);
write("resource_pack/texts/ja_JP.lang", `tile.${BLOCK}.name=斜めの液体(試作)\n`);
write("resource_pack/texts/languages.json", ["en_US", "ja_JP"]);

const clearShapes = findClearShapes(toCanonical);
console.log(`${clearShapes.length} shapes in the translucent sample`);
for (const sample of SAMPLES) {
  write(`behavior_pack/blocks/clear_${sample.way}.json`, makeClearBlock(sample, clearShapes, textures, { culling: CLEAR_CULLING, stretch: STRETCH }));
}
write("behavior_pack/scripts/clear-shapes.js", `// Written by tools/generate.mjs: the corners of every model, and whether it is above more water, of the translucent sample\nexport const CLEAR_SHAPES = ${JSON.stringify(clearShapes.map(toShapeKey), null, 2)};\n`);
write("resource_pack/models/blocks/clear_sample.geo.json", { format_version: "1.21.0", "minecraft:geometry": SAMPLES.flatMap(({ way }) => makeClearGeometry(way, clearShapes)) });
const shareSamples = SHARE_SAMPLES.filter(({ isShared }) => isShared).map((sample) => {
  const result = makeShareSample(sample, clearShapes, textures);
  write(`behavior_pack/blocks/${sample.way}.json`, result.block);
  return result;
});
write("resource_pack/models/blocks/share_sample.geo.json", { format_version: "1.21.0", "minecraft:geometry": shareSamples.flatMap(({ geometries }) => geometries) });
for (const { file, paint, frames, size } of textures) {
  write(`resource_pack/textures/blocks/${file}.png`, makeTexture(frames, paint, size));
}
