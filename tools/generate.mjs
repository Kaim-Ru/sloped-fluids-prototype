// node tools/generate.mjs
// Writes the models, the block, the culling rules and the shape table of both packs.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { deflateSync, crc32 } from "node:zlib";
import { findClearShapes, getClearTextures, makeClearBlock, makeClearGeometry, toShapeKey } from "./clear-sample.mjs";
import { buildBones, DIAGONAL_PICTURE_SIZE, DIAGONAL_PIXELS, EDGE_PIXELS, EDGE_STRIPS, STRETCH } from "./shape.mjs";
import { SAMPLES, SHARE_SAMPLES } from "../behavior_pack/scripts/clear-scene.js";
import { makeShareCullings, makeShareSample } from "./share-sample.mjs";
import { COVERED, FALLING_STEPS, SOURCE_STEPS, getCornerSteps } from "../behavior_pack/scripts/heights.js";

const ROOT = join(import.meta.dirname, "..");
const VALUES_PER_STATE = 16;
const LEVELS = 9;
const HEARTBEAT_TICKS = [600, 1200];
const QUARTER_TURNS = [0, 1, 2, 3];
const BLOCK = "shear:fluid";
const CULLING = "shear:fluid";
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
  return [...shapes].map(([key, levels]) => ({ corners: key.split(",").map(Number), levels: [...levels].sort((a, b) => a - b) }));
}

/** Numbers the pairs of shape and level. Those of one shape share all but the lowest state. */
function numberLooks(shapes) {
  let next = 0;
  for (const shape of shapes) {
    if ((next % VALUES_PER_STATE) + shape.levels.length > VALUES_PER_STATE) {
      next = Math.ceil(next / VALUES_PER_STATE) * VALUES_PER_STATE;
    }
    shape.firstLook = next;
    next += shape.levels.length;
  }
  return next;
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

function makeBlock(shapes, lookCount) {
  // The diagonal pattern has holes, and all materials of a block have to be drawn the same way
  const material = (texture, isDimmedByGame) => ({ texture, render_method: "alpha_test_single_sided", ambient_occlusion: 0, face_dimming: isDimmedByGame });
  /** Sides have their brightness in the picture, so it has to change places when the block is turned. */
  const materials = (isTurnedSideways) => ({
    "*": material("shear_fluid_still", true),
    top_flow: material("shear_fluid_flow", true),
    top_edge_to_east: material("shear_fluid_edge_to_east", true),
    top_edge_to_west: material("shear_fluid_edge_to_west", true),
    top_flow_diagonal: material("shear_fluid_flow_diagonal", true),
    side_north_south: material(isTurnedSideways ? "shear_fluid_side_dark" : "shear_fluid_side_light", false),
    side_west_east: material(isTurnedSideways ? "shear_fluid_side_light" : "shear_fluid_side_dark", false),
  });
  const geometry = (index) => ({ identifier: `geometry.shear_fluid_${index}`, culling: CULLING });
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
        "minecraft:geometry": geometry(0),
        "minecraft:material_instances": materials(false),
        "minecraft:collision_box": false,
        // Stretched along with the model
        "minecraft:selection_box": { origin: [-8, 7, -8], size: [16, 1, 16] },
        "minecraft:light_dampening": 0,
        "minecraft:destructible_by_mining": { seconds_to_destroy: 0 },
        "minecraft:destructible_by_explosion": { explosion_resistance: 100 },
        "minecraft:loot": "loot_tables/empty.json",
        "minecraft:replaceable": {},
        "minecraft:movable": { movement_type: "popped" },
        "minecraft:precipitation_interactions": { precipitation_behavior: "obstruct_rain" },
        "minecraft:liquid_detection": { detection_rules: [{ liquid_type: "water", can_contain_liquid: false, on_liquid_touches: "blocking" }] },
        // Only picks up what was still flowing when the world was closed, and changes that nobody reported
        "minecraft:tick": { interval_range: HEARTBEAT_TICKS, looping: true },
        "shear:flow": {},
        "minecraft:transformation": { scale: [1, STRETCH, 1] },
      },
      permutations: [
        ...shapes.map(({ firstLook, levels }, index) => ({
          condition: [
            `q.block_state('shear:look_high') == ${Math.floor(firstLook / VALUES_PER_STATE ** 2)}`,
            `q.block_state('shear:look_middle') == ${Math.floor(firstLook / VALUES_PER_STATE) % VALUES_PER_STATE}`,
            `q.block_state('shear:look_low') >= ${firstLook % VALUES_PER_STATE}`,
            `q.block_state('shear:look_low') < ${(firstLook % VALUES_PER_STATE) + levels.length}`,
          ].join(" && "),
          components: { "minecraft:geometry": geometry(index) },
        })),
        ...QUARTER_TURNS.slice(1).map((turns) => ({
          condition: `q.block_state('shear:turn') == ${turns}`,
          components: {
            "minecraft:transformation": { rotation: [0, turns === 3 ? -90 : turns * 90, 0], scale: [1, STRETCH, 1] },
            ...(turns % 2 === 1 && { "minecraft:material_instances": materials(true) }),
          },
        })),
      ],
    },
  };
}

/**
 * Neighbours share their corner heights, so any side between two of these blocks is hidden.
 * The top has no rule: every rule also hides a face below a full opaque block, which would
 * leave a hole under everything that is built on the fluid.
 */
const makeCulling = (identifier, rules) => ({
  format_version: "1.21.80",
  "minecraft:block_culling_rules": { description: { identifier }, rules },
});
const hideSides = ["north", "south", "west", "east"].map((side) => ({ direction: side, condition: "same_block", geometry_part: { bone: side } }));
const hideBottom = { direction: "down", condition: "same_block", geometry_part: { bone: "bottom" } };

const isWave = (x, y, length) => (y + Math.round(2 * Math.sin((x * Math.PI) / 8)) + 32) % 8 < length;
const paintStill = (x, y) => (isWave(x, y, 1) ? [70, 146, 210] : [48, 118, 190]);
/** Streaks that move by one pixel per frame towards the top of the picture. */
const paintFlow = (x, y, frame) => {
  const row = (y + frame) % 16;
  if ((x * 5 + Math.floor(x / 3) * 7) % 16 === row || (x * 5 + Math.floor(x / 3) * 7 + 1) % 16 === row) return [120, 190, 232];
  return x % 5 === 0 ? [58, 130, 200] : [48, 118, 190];
};

/** The same in lanes for a face that is turned by 45 degrees, repeated every 11 pixels. */
const paintDiagonalLanes = (x, y, frame) => {
  const [lane, row] = [x % EDGE_PIXELS, (y + frame) % EDGE_PIXELS];
  const start = (lane * 4) % EDGE_PIXELS;
  const isEmpty = lane === 3 || lane === 7;
  if (!isEmpty && (row === start || row === (start + 1) % EDGE_PIXELS)) return [120, 190, 232];
  return lane === 0 || lane === 5 ? [58, 130, 200] : [48, 118, 190];
};

/**
 * Pixels that are not wholly inside the block are transparent. All others are opaque, also
 * where there is no pattern: the game fades one frame into the next, and between opaque and
 * transparent that would be a jump.
 */
const paintDiagonalFlow = (x, y, frame) => {
  const half = DIAGONAL_PIXELS / 2;
  const isInBlock = Math.abs(x + 0.5 - half) + Math.abs(y + 0.5 - half) < half;
  return [...paintDiagonalLanes(x, y, frame), isInBlock ? 255 : 0];
};

/**
 * For the surface below the turned face. All that shows of it are the halves of the pixels
 * that the edge of the block cuts. Every side has its own strip of them beside the plain
 * part, because at the corners two sides would need different colours in one pixel.
 */
const paintEdge = (isToEast) => (x, y, frame) => {
  const isInStrip = (position, side) => position >= EDGE_STRIPS[side] && position < EDGE_STRIPS[side] + 2;
  // From the middle of the block to the middle of the pixel, from -1 to 1
  const toMiddle = (position) => (Math.min(position, EDGE_PIXELS - 1) * 2 + 1) / EDGE_PIXELS - 1;
  const places = { N: [toMiddle(x), -1], S: [toMiddle(x), 1], W: [-1, toMiddle(y)], E: [1, toMiddle(y)] };
  const side = ["N", "S"].find((name) => isInStrip(y, name)) ?? ["W", "E"].find((name) => isInStrip(x, name));
  if (!side) return [48, 118, 190];
  const [east, south] = places[side];
  // The same place on the turned face
  const turn = isToEast ? 1 : -1;
  const toPixel = (position) => Math.round((position / 2 + 1) * EDGE_PIXELS - 0.5);
  return paintDiagonalLanes(toPixel(east + turn * south), toPixel(south - turn * east), frame);
};

/** How bright the game shows the sides of a block. */
const SIDE_BRIGHTNESS = { light: 0.8, dark: 0.6 };
const FLOW_TICKS_PER_FRAME = {
  shear_fluid_flow: 2,
  shear_fluid_flow_diagonal: 2,
  shear_fluid_edge_to_east: 2,
  shear_fluid_edge_to_west: 2,
  shear_fluid_side_light: 2,
  shear_fluid_side_dark: 2,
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

const clearTextures = getClearTextures(paintFlow, paintStill).map((texture) => ({ ...texture, file: `shear_clear_${texture.name}` }));
for (const { file } of clearTextures.filter(({ frames }) => frames > 1)) FLOW_TICKS_PER_FRAME[file] = 2;

const shapes = findShapes();
const lookCount = numberLooks(shapes);
console.log(`${shapes.length} shapes, ${lookCount} looks`);
const RESOURCE_UUID = "5d1c3a5e-0f0b-4f55-9a51-6c1f0f5e7a02";
write("behavior_pack/manifest.json", makeManifest("Sheared Fluid Test", "5d1c3a5e-0f0b-4f55-9a51-6c1f0f5e7a01", [
  { type: "data", uuid: "5d1c3a5e-0f0b-4f55-9a51-6c1f0f5e7a03" },
  { type: "script", language: "javascript", entry: "scripts/main.js", uuid: "5d1c3a5e-0f0b-4f55-9a51-6c1f0f5e7a04" },
], [{ module_name: "@minecraft/server", version: "2.12.0" }, { uuid: RESOURCE_UUID, version: [1, 0, 0] }]));
write("resource_pack/manifest.json", makeManifest("Sheared Fluid Test Resources", RESOURCE_UUID, [
  { type: "resources", uuid: "5d1c3a5e-0f0b-4f55-9a51-6c1f0f5e7a05" },
], undefined));
write("behavior_pack/blocks/fluid.json", makeBlock(shapes, lookCount));
write("behavior_pack/loot_tables/empty.json", { pools: [] });
write("behavior_pack/scripts/shapes.js", `// Written by tools/generate.mjs: the corners, the levels and the number of the first of them\nexport const SHAPES = [\n${shapes.map((shape) => JSON.stringify([shape.corners, shape.levels, shape.firstLook])).join(",\n")}\n];\n`);
write("resource_pack/models/blocks/fluid.geo.json", {
  format_version: "1.21.0",
  "minecraft:geometry": shapes.map(({ corners }, index) => ({
    description: { identifier: `geometry.shear_fluid_${index}`, texture_width: 16, texture_height: 16, visible_bounds_width: 2, visible_bounds_height: 2, visible_bounds_offset: [0, 0.5, 0] },
    bones: buildBones(corners),
  })),
}, 0);
write("resource_pack/block_culling/fluid.json", makeCulling(CULLING, [...hideSides, hideBottom]));
// The game reports bones that a model does not have, and the samples have no bottom
write("resource_pack/block_culling/clear_sample.json", makeCulling(CLEAR_CULLING, hideSides));
for (const { identifier, rules } of makeShareCullings()) {
  write(`resource_pack/block_culling/${identifier.replace("shear:", "")}.json`, makeCulling(identifier, rules));
}
write("resource_pack/textures/terrain_texture.json", { resource_pack_name: "shear", texture_name: "atlas.terrain", texture_data: Object.fromEntries(["shear_fluid_still", ...Object.keys(FLOW_TICKS_PER_FRAME), ...clearTextures.map(({ file }) => file)].map((name) => [name, { textures: `textures/blocks/${name}` }])) });
write("resource_pack/textures/flipbook_textures.json", Object.entries(FLOW_TICKS_PER_FRAME).map(([name, ticks]) => ({ flipbook_texture: `textures/blocks/${name}`, atlas_tile: name, ticks_per_frame: ticks })));
write("resource_pack/textures/blocks/shear_fluid_still.png", makeTexture(1, paintStill));
write("resource_pack/textures/blocks/shear_fluid_flow.png", makeTexture(16, paintFlow));
write("resource_pack/textures/blocks/shear_fluid_flow_diagonal.png", makeTexture(EDGE_PIXELS, paintDiagonalFlow, DIAGONAL_PICTURE_SIZE));
write("resource_pack/textures/blocks/shear_fluid_edge_to_east.png", makeTexture(EDGE_PIXELS, paintEdge(true)));
write("resource_pack/textures/blocks/shear_fluid_edge_to_west.png", makeTexture(EDGE_PIXELS, paintEdge(false)));
for (const [name, brightness] of Object.entries(SIDE_BRIGHTNESS)) {
  const paint = (...position) => paintFlow(...position).map((value) => Math.round(value * brightness));
  write(`resource_pack/textures/blocks/shear_fluid_side_${name}.png`, makeTexture(16, paint));
}
write("resource_pack/texts/en_US.lang", `tile.${BLOCK}.name=Sheared Fluid\n`);
write("resource_pack/texts/ja_JP.lang", `tile.${BLOCK}.name=斜めの液体(試作)\n`);
write("resource_pack/texts/languages.json", ["en_US", "ja_JP"]);

const clearShapes = findClearShapes(toCanonical);
console.log(`${clearShapes.length} shapes in the translucent sample`);
for (const sample of SAMPLES) {
  write(`behavior_pack/blocks/clear_${sample.way}.json`, makeClearBlock(sample, clearShapes, clearTextures, { culling: CLEAR_CULLING, stretch: STRETCH }));
}
write("behavior_pack/scripts/clear-shapes.js", `// Written by tools/generate.mjs: the corners of every model, and whether it is above more water, of the translucent sample\nexport const CLEAR_SHAPES = ${JSON.stringify(clearShapes.map(toShapeKey), null, 2)};\n`);
write("resource_pack/models/blocks/clear_sample.geo.json", { format_version: "1.21.0", "minecraft:geometry": SAMPLES.flatMap(({ way }) => makeClearGeometry(way, clearShapes)) });
const shareSamples = SHARE_SAMPLES.filter(({ isShared }) => isShared).map((sample) => {
  const [result, whole] = [clearShapes, shapes].map((some) => makeShareSample(sample, some, { stretch: STRETCH, textures: clearTextures }));
  console.log(`${sample.way}: ${result.geometries.length} models in the sample, ${whole.geometries.length} for all shapes`);
  write(`behavior_pack/blocks/${sample.way}.json`, result.block);
  return result;
});
write("resource_pack/models/blocks/share_sample.geo.json", { format_version: "1.21.0", "minecraft:geometry": shareSamples.flatMap(({ geometries }) => geometries) });
for (const { file, paint, frames, size } of clearTextures) {
  write(`resource_pack/textures/blocks/${file}.png`, makeTexture(frames, paint, size));
}
