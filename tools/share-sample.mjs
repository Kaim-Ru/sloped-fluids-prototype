// A sample in which shapes that only differ in height share their model. The height comes from
// the transformation of the block. The sides have to end at the floor of the cell, so the
// model has those of every height, and the block shows one of them.
//
// What did not work out:
// - Sides that go on into the floor: above more water they stick out through its surface.
// - Mirrored models (a scale of -1): they show their back, so the water is gone from above.
// - Steepness from more stretching: the game allows 30 pixels after that and also counts
//   what is hidden, which leaves 354 instead of 362 models.
import { COVERED, FALLING_STEPS } from "../behavior_pack/scripts/heights.js";
import { makeBlock, makeGeometry, makeMaterials, sideAboveWater, topFaces, toRotation, toShapeCondition, toSteadyPixels } from "./clear-sample.mjs";

/** The way of the other samples whose top this one has. */
const TOP = "drawn64";
const SIDES = ["north", "south", "west", "east"];
const TURNS = [0, 1, 2, 3];

/** Splits a shape into its form and how high that lies. */
function takeApart(corners) {
  const isCovered = corners.every((corner) => corner === COVERED);
  const steps = corners.map((corner) => Math.min(corner, FALLING_STEPS));
  const lowest = Math.min(...steps);
  const form = steps.map((step) => step - lowest);
  return { key: `${form}${isCovered ? " covered" : ""}`, form, isCovered, lowest };
}

const toBone = (side, lowest) => `${side}_${lowest}`;
const toCulling = (lowest) => `shear:share_${lowest}`;

/** The rules that hide the sides between two blocks, one set for each height. */
export const makeShareCullings = () => Array.from({ length: FALLING_STEPS + 1 }, (_, lowest) => ({
  identifier: toCulling(lowest),
  rules: SIDES.map((side) => ({ direction: side, condition: "same_block", geometry_part: { bone: toBone(side, lowest) } })),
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

const getEnds = ([nw, ne, se, sw]) => ({ north: [nw, ne], south: [sw, se], west: [nw, sw], east: [ne, se] });

function makeBones({ form, isCovered, heights }) {
  const toModel = (lowest) => form.map((rise) => toSteadyPixels(rise + lowest));
  // The lowest corner is in the middle of the model, where scaling does not move it
  const topHeights = toModel(0).map((height) => height - toSteadyPixels(0) + 8);
  const sides = heights.flatMap((lowest) => SIDES.map((side) => ({
    name: toBone(side, lowest),
    cubes: sideAboveWater(side, ...getEnds(toModel(lowest))[side], toSteadyPixels(lowest)),
  })));
  return [...(isCovered ? [] : [{ name: "top", cubes: topFaces(TOP, form, topHeights) }]), ...sides];
}

/** The models and the block for some shapes. */
export function makeShareSample({ way, block }, shapes, { stretch, textures }) {
  const looks = shapes.map(({ corners }) => takeApart(corners));
  const forms = groupByForm(looks);
  const keys = [...forms.keys()];
  const toIdentifier = (key) => `geometry.shear_${way}_${keys.indexOf(key)}`;

  const toGeometry = ({ key, lowest }) => {
    const hidden = forms.get(key).heights.filter((height) => height !== lowest);
    return {
      identifier: toIdentifier(key),
      culling: toCulling(lowest),
      ...(hidden.length > 0 && { bone_visibility: Object.fromEntries(hidden.flatMap((height) => SIDES.map((side) => [toBone(side, height), false]))) }),
    };
  };
  const toTransformation = ({ lowest }, turn) => ({
    // In blocks
    translation: [0, (toSteadyPixels(lowest) - 8) / 16, 0],
    rotation: toRotation(turn),
    scale: [1, stretch, 1],
  });
  const materials = makeMaterials(TOP, textures);

  return {
    geometries: [...forms].map(([key, form]) => makeGeometry(toIdentifier(key), makeBones(form))),
    block: makeBlock(block, looks.length, {
      "minecraft:geometry": toGeometry(looks[0]),
      "minecraft:material_instances": materials(false),
      "minecraft:transformation": toTransformation(looks[0], 0),
    }, [
      ...looks.map((look, index) => ({ condition: toShapeCondition(index), components: { "minecraft:geometry": toGeometry(look) } })),
      ...looks.flatMap((look, index) => TURNS.map((turn) => ({
        condition: `${toShapeCondition(index)} && q.block_state('shear:turn') == ${turn}`,
        components: { "minecraft:transformation": toTransformation(look, turn) },
      }))),
      { condition: "q.block_state('shear:turn') == 1 || q.block_state('shear:turn') == 3", components: { "minecraft:material_instances": materials(true) } },
    ]),
  };
}
