// node tools/generate.mjs
// Writes the models, the block, the culling rules and the shape table of both packs.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { deflateSync, crc32 } from "node:zlib";
import { buildBones, STRETCH } from "./shape.mjs";
import { FALLING_STEPS, SOURCE_STEPS, getCornerSteps } from "../behavior_pack/scripts/heights.js";

const ROOT = join(import.meta.dirname, "..");
const VALUES_PER_STATE = 16;
const MAX_SHAPES = VALUES_PER_STATE ** 2;
const QUARTER_TURNS = [0, 1, 2, 3];
const BLOCK = "shear:fluid";
const CULLING = "shear:fluid";

const turnCorners = (corners, turns) => corners.map((_, index) => corners[(index + turns) % 4]);

/** The same shape for all four turns: the one that falls towards the north. */
function toCanonical(corners) {
  const northness = ([nw, ne, se, sw]) => se + sw - nw - ne;
  return QUARTER_TURNS.map((turns) => turnCorners(corners, turns))
    .sort((a, b) => northness(b) - northness(a) || a.join().localeCompare(b.join()))[0];
}

function makeRandom(seed) {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

/** Counts the shapes that turn up in small random pools, with and without walls. */
function countSampledShapes() {
  const counts = new Map();
  const size = 24;
  for (let seed = 1; seed <= 400; seed++) {
    const random = makeRandom(seed);
    const cells = new Map();
    const keyOf = (x, z) => `${x},${z}`;
    const walls = [0, 0.05, 0.15][seed % 3];
    for (let x = 0; x < size; x++) {
      for (let z = 0; z < size; z++) {
        if (random() < walls) cells.set(keyOf(x, z), -1);
      }
    }
    const queue = [];
    for (let i = 0; i < 1 + (seed % 5); i++) {
      const [x, z] = [Math.floor(random() * size), Math.floor(random() * size)];
      if (!cells.has(keyOf(x, z))) {
        cells.set(keyOf(x, z), seed % 4 === 0 ? FALLING_STEPS : SOURCE_STEPS);
        queue.push([x, z]);
      }
    }
    for (const [x, z] of queue) {
      const next = Math.min(cells.get(keyOf(x, z)), SOURCE_STEPS) - 1;
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const [nx, nz] = [x + dx, z + dz];
        if (next > 0 && nx >= 0 && nz >= 0 && nx < size && nz < size && !cells.has(keyOf(nx, nz))) {
          cells.set(keyOf(nx, nz), next);
          queue.push([nx, nz]);
        }
      }
    }
    for (const [x, z] of queue) {
      const key = toCanonical(getCornerSteps((dx, dz) => cells.get(keyOf(x + dx, z + dz)) ?? 0)).join();
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return counts;
}

function chooseShapes() {
  const flat = Array.from({ length: FALLING_STEPS }, (_, index) => Array(4).fill(index + 1).join());
  const seenFile = join(ROOT, "tools", "seen-shapes.json");
  const seen = existsSync(seenFile) ? JSON.parse(readFileSync(seenFile, "utf8")).map((corners) => toCanonical(corners).join()) : [];
  const sampled = [...countSampledShapes()].sort((a, b) => b[1] - a[1]).map(([key]) => key);
  const all = [...new Set([...flat, ...seen, ...sampled])];
  console.log(`${all.length} shapes found, ${Math.min(all.length, MAX_SHAPES)} kept, ${seen.length} of them seen in the demo`);
  return all.slice(0, MAX_SHAPES).map((key) => key.split(",").map(Number));
}

const round = (value) => (typeof value === "number" ? Number(value.toFixed(6)) : value);

function write(path, data) {
  mkdirSync(dirname(join(ROOT, path)), { recursive: true });
  writeFileSync(join(ROOT, path), typeof data === "string" || Buffer.isBuffer(data) ? data : `${JSON.stringify(data, (_, value) => round(value), 1)}\n`);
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

function makeBlock(shapes) {
  const geometry = (index) => ({ identifier: `geometry.shear_fluid_${index}`, culling: CULLING });
  const values = Array.from({ length: VALUES_PER_STATE }, (_, index) => index);
  return {
    format_version: "1.26.60",
    "minecraft:block": {
      description: {
        identifier: BLOCK,
        menu_category: { category: "none" },
        states: { "shear:shape_high": values, "shear:shape_low": values, "shear:turn": QUARTER_TURNS },
      },
      components: {
        "minecraft:geometry": geometry(0),
        "minecraft:material_instances": { "*": { texture: "shear_fluid", render_method: "opaque", ambient_occlusion: 0, face_dimming: true } },
        "minecraft:collision_box": false,
        // Stretched along with the model
        "minecraft:selection_box": { origin: [-8, 7, -8], size: [16, 1, 16] },
        "minecraft:light_dampening": 0,
        "minecraft:destructible_by_mining": { seconds_to_destroy: 0 },
        "minecraft:transformation": { scale: [1, STRETCH, 1] },
      },
      permutations: [
        ...shapes.map((_, index) => ({
          condition: `q.block_state('shear:shape_high') == ${Math.floor(index / VALUES_PER_STATE)} && q.block_state('shear:shape_low') == ${index % VALUES_PER_STATE}`,
          components: { "minecraft:geometry": geometry(index) },
        })),
        ...QUARTER_TURNS.slice(1).map((turns) => ({
          condition: `q.block_state('shear:turn') == ${turns}`,
          components: { "minecraft:transformation": { rotation: [0, turns === 3 ? -90 : turns * 90, 0], scale: [1, STRETCH, 1] } },
        })),
      ],
    },
  };
}

/** Neighbours share their corner heights, so any side between two of these blocks is hidden. */
const culling = {
  format_version: "1.21.80",
  "minecraft:block_culling_rules": {
    description: { identifier: CULLING },
    rules: [
      ...["north", "south", "west", "east"].map((side) => ({ direction: side, condition: "same_block", geometry_part: { bone: side } })),
      { direction: "up", condition: "same_block", geometry_part: { bone: "top" } },
      { direction: "down", condition: "same_block", geometry_part: { bone: "bottom" } },
    ],
  },
};

/** A 16x16 picture with a border, so that the shape of every block can be read in game. */
function makeTexture() {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const [length, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
    length.writeUInt32BE(data.length);
    sum.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, sum]);
  };
  const header = Buffer.from([0, 0, 0, 16, 0, 0, 0, 16, 8, 2, 0, 0, 0]);
  const rows = Array.from({ length: 16 }, (_, y) => [0, ...Array.from({ length: 16 }, (_, x) => {
    if (x === 0 || y === 0) return [120, 200, 235];
    return (x + y * 3) % 7 === 0 ? [62, 138, 205] : [48, 118, 190];
  }).flat()]);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header), chunk("IDAT", deflateSync(Buffer.from(rows.flat()))), chunk("IEND", Buffer.alloc(0)),
  ]);
}

const shapes = chooseShapes();
const RESOURCE_UUID = "5d1c3a5e-0f0b-4f55-9a51-6c1f0f5e7a02";
write("behavior_pack/manifest.json", makeManifest("Sheared Fluid Test", "5d1c3a5e-0f0b-4f55-9a51-6c1f0f5e7a01", [
  { type: "data", uuid: "5d1c3a5e-0f0b-4f55-9a51-6c1f0f5e7a03" },
  { type: "script", language: "javascript", entry: "scripts/main.js", uuid: "5d1c3a5e-0f0b-4f55-9a51-6c1f0f5e7a04" },
], [{ module_name: "@minecraft/server", version: "2.8.0" }, { uuid: RESOURCE_UUID, version: [1, 0, 0] }]));
write("resource_pack/manifest.json", makeManifest("Sheared Fluid Test Resources", RESOURCE_UUID, [
  { type: "resources", uuid: "5d1c3a5e-0f0b-4f55-9a51-6c1f0f5e7a05" },
], undefined));
write("behavior_pack/blocks/fluid.json", makeBlock(shapes));
write("behavior_pack/scripts/shapes.js", `// Written by tools/generate.mjs\nexport const SHAPES = ${JSON.stringify(shapes)};\n`);
write("resource_pack/models/blocks/fluid.geo.json", {
  format_version: "1.21.0",
  "minecraft:geometry": shapes.map((corners, index) => ({
    description: { identifier: `geometry.shear_fluid_${index}`, texture_width: 16, texture_height: 16, visible_bounds_width: 2, visible_bounds_height: 2, visible_bounds_offset: [0, 0.5, 0] },
    bones: buildBones(corners),
  })),
});
write("resource_pack/block_culling/fluid.json", culling);
write("resource_pack/textures/terrain_texture.json", { resource_pack_name: "shear", texture_name: "atlas.terrain", texture_data: { shear_fluid: { textures: "textures/blocks/shear_fluid" } } });
write("resource_pack/textures/blocks/shear_fluid.png", makeTexture());
write("resource_pack/texts/en_US.lang", `tile.${BLOCK}.name=Sheared Fluid\n`);
write("resource_pack/texts/ja_JP.lang", `tile.${BLOCK}.name=斜めの液体(試作)\n`);
write("resource_pack/texts/languages.json", ["en_US", "ja_JP"]);
