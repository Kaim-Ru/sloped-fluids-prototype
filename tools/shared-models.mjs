// Shapes that only differ in height share their model. The height comes from the
// transformation of the block. The sides have to end at the floor of the cell, so the model
// has those of every height, and the block shows one of them.
//
// What did not work out:
// - Sides that go on into the floor: above more water they stick out through its surface.
// - Mirrored models (a scale of -1): they show their back, so the water is gone from above.
// - Steepness from more stretching: the game allows 30 pixels after that and also counts
//   what is hidden, which leaves 354 instead of 362 models.
import { COVERED, FALLING_STEPS, toSteadyPixels } from "../behavior_pack/scripts/heights.js";
import { floorRow, makeBlock, makeGeometry, makeMaterials, sideAboveWater, topFaces, toRotation, toShapeCondition } from "./clear-sample.mjs";
import { cube, STRETCH } from "./shape.mjs";

/** The way of the samples that the top is made in. */
const TOP = "drawn64";
const SIDES = ["north", "south", "west", "east"];
/** What goes down to the floor of the cell, and where to. */
const PARTS = [...SIDES.map((side) => [side, side]), ["bottom", "down"]];
const TURNS = [0, 1, 2, 3];
// In the plane of the floor, the two would flicker
const BOTTOM_HEIGHT = 0.01;
const SELECTION_HEIGHT = 8;

export const getLowest = (corners) => Math.min(...corners, FALLING_STEPS);

/** Splits a shape into its form and how high that lies. */
function takeApart(corners) {
  const isCovered = corners.every((corner) => corner === COVERED);
  const lowest = getLowest(corners);
  const form = corners.map((corner) => Math.min(corner, FALLING_STEPS) - lowest);
  return { key: `${form}${isCovered ? " covered" : ""}`, form, isCovered, lowest };
}

const toBone = (part, lowest) => `${part}_${lowest}`;
const toCulling = (lowest) => `shear:height_${lowest}`;

/**
 * The rules that hide what lies between two blocks, one set for each height. The top has
 * none: every rule also hides a face below a full opaque block, which would leave a hole
 * under everything that is built on the fluid.
 */
export const makeSharedCullings = () => Array.from({ length: FALLING_STEPS + 1 }, (_, lowest) => ({
  identifier: toCulling(lowest),
  rules: PARTS.map(([part, direction]) => ({ direction, condition: "same_block", geometry_part: { bone: toBone(part, lowest) } })),
}));

/** Joins the looks that have the same form. */
function groupByForm(looks) {
  const forms = new Map();
  for (const look of looks) {
    const { form, isCovered, heights } = forms.get(look.key) ?? { ...look, heights: [] };
    forms.set(look.key, { form, isCovered, heights: heights.includes(look.lowest) ? heights : [...heights, look.lowest] });
  }
  return forms;
}

/**
 * Shows the surface from inside the fluid as well: faces are only seen from their front. The
 * face below has its picture upside down compared to the one above, so both lie the same way.
 */
function addUnderside(top) {
  const { uv: [u, v], uv_size: [width, height], ...material } = top.uv.up;
  return { ...top, uv: { ...top.uv, down: { uv: [u, v + height], uv_size: [width, -height], ...material } } };
}

const getEnds = ([nw, ne, se, sw]) => ({ north: [nw, ne], south: [sw, se], west: [nw, sw], east: [ne, se] });
/** The lowest corner is in the middle of the model, where scaling does not move it. */
const toModelHeight = (height, lowest) => 8 + (height - toSteadyPixels(lowest)) / STRETCH;

function makeBones({ form, isCovered, heights }, { getSlant, isOpaque }) {
  const getHeights = (lowest) => form.map((rise) => toSteadyPixels(rise + lowest));
  const topHeights = getHeights(0).map((height) => height - toSteadyPixels(0) + 8);
  const makeSide = (side, [low, high], base) => [
    ...sideAboveWater(side, low, high, base, getSlant),
    // Seen through, two faces in one place would be darker
    ...(isOpaque && low !== high ? floorRow(side, low, high, base) : []),
  ];
  const lowerParts = heights.flatMap((lowest) => {
    const y = toModelHeight(BOTTOM_HEIGHT, lowest);
    const ends = getEnds(getHeights(lowest));
    return [
      ...SIDES.map((side) => ({ name: toBone(side, lowest), cubes: makeSide(side, ends[side], toSteadyPixels(lowest)) })),
      { name: toBone("bottom", lowest), cubes: [cube([0, y, 0], [16, y, 16], "down", { uv: [0, 0], uv_size: [16, 16] })] },
    ];
  });
  return [...(isCovered ? [] : [{ name: "top", cubes: topFaces(TOP, form, topHeights).map(addUnderside) }]), ...lowerParts];
}

/** The models for some shapes, and the component that shows each of them. For `getSlant`, see `sideAboveWater`. */
export function shareModels(name, shapes, { getSlant, isOpaque = false } = {}) {
  const looks = shapes.map(({ corners }) => takeApart(corners));
  const forms = groupByForm(looks);
  const keys = [...forms.keys()];
  const toIdentifier = (key) => `geometry.shear_${name}_${keys.indexOf(key)}`;
  return {
    geometries: [...forms].map(([key, form]) => makeGeometry(toIdentifier(key), makeBones(form, { getSlant, isOpaque }))),
    components: looks.map(({ key, lowest }) => {
      const hidden = forms.get(key).heights.filter((height) => height !== lowest);
      return {
        identifier: toIdentifier(key),
        culling: toCulling(lowest),
        ...(hidden.length > 0 && { bone_visibility: Object.fromEntries(hidden.flatMap((height) => PARTS.map(([part]) => [toBone(part, height), false]))) }),
      };
    }),
  };
}

/** Moves a shared model to its height. This moves the selection box as well. */
export const placeAt = (lowest, turn) => ({
  "minecraft:transformation": {
    // In blocks
    translation: [0, (toSteadyPixels(lowest) - 8) / 16, 0],
    rotation: toRotation(turn),
    scale: [1, STRETCH, 1],
  },
  "minecraft:selection_box": { origin: [-8, toModelHeight(0, lowest), -8], size: [16, SELECTION_HEIGHT / STRETCH, 16] },
});

/** The top has full brightness from both sides; the game would dim the one below. */
export const makeSharedMaterials = (textures, look) => (isTurnedSideways) =>
  Object.fromEntries(Object.entries(makeMaterials(TOP, textures, look)(isTurnedSideways)).map(([name, material]) => [name, { ...material, face_dimming: false }]));

export const turnMaterials = (materials) => ({
  condition: "q.block_state('shear:turn') == 1 || q.block_state('shear:turn') == 3",
  components: { "minecraft:material_instances": materials(true) },
});

/** A sample that shows nothing but some shapes. */
export function makeShareSample({ way, block }, shapes, textures) {
  const { geometries, components } = shareModels(way, shapes);
  const lowests = shapes.map(({ corners }) => getLowest(corners));
  const materials = makeSharedMaterials(textures);
  return {
    geometries,
    block: makeBlock(block, shapes.length, {
      "minecraft:geometry": components[0],
      "minecraft:material_instances": materials(false),
      ...placeAt(lowests[0], 0),
    }, [
      ...components.map((geometry, index) => ({ condition: toShapeCondition(index), components: { "minecraft:geometry": geometry } })),
      ...lowests.flatMap((lowest, index) => TURNS.map((turn) => ({
        condition: `${toShapeCondition(index)} && q.block_state('shear:turn') == ${turn}`,
        components: placeAt(lowest, turn),
      }))),
      turnMaterials(materials),
    ]),
  };
}
