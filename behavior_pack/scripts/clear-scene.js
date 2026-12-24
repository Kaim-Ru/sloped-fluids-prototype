// The still scene of the translucent sample: a source on a pillar, in a pool with a rim.
// Heights are in ninths of a block, seen from the pillar. y is 0 in the pool and 1 on the pillar.
import { FALLING_STEPS, SOURCE_STEPS } from "./heights.js";

/** The ways to make the top (see TOPS in tools/clear-sample.mjs), in the order they are placed. */
export const SAMPLES = [
  { way: "layers", block: "shear:clear_sample", label: "Current sample\n2 layers, 1 color" },
  { way: "upright", block: "shear:clear_upright", label: "Option 1\nMoves diagonally,\nnot rotated" },
  { way: "turned", block: "shear:clear_turned", label: "Option 2\n45°, pixel edges" },
  { way: "strips", block: "shear:clear_strips", label: "Strips\n45°, 44 pieces" },
  { way: "filled", block: "shear:clear_filled", label: "Option 3\n45°, separate\nedge texture" },
  { way: "drawn32", block: "shear:clear_drawn32", label: "Option 4\n45° drawn on\n1 face, 32 px" },
  { way: "drawn64", block: "shear:clear_drawn64", label: "Option 5\n45° drawn on\n1 face, 64 px" },
];

/** Shapes that share their models (see tools/shared-models.mjs), beside those that each have their own. */
export const SHARE_SAMPLES = [
  { way: "drawn64", block: "shear:clear_drawn64", label: "Base (option 5)\nNothing shared" },
  { way: "share_height", block: "shear:share_height", label: "Shared heights\nSides switched", isShared: true },
];

/** From the pillar to the rim. */
export const RADIUS = 5;
/** A block of glass that stands in the water. */
export const GLASS = [3, 2];

const isSolid = (x, z) => (x === 0 && z === 0) || (x === GLASS[0] && z === GLASS[1]) || Math.max(Math.abs(x), Math.abs(z)) >= RADIUS;
const SIDES = [[1, 0], [-1, 0], [0, 1], [0, -1]];

/** How high the water in the pool stands, going out from the four cells it falls into. */
function spread() {
  const steps = new Map(SIDES.map((side) => [side.join(), FALLING_STEPS]));
  let edge = SIDES;
  for (let next = SOURCE_STEPS - 1; next > 0; next--) {
    const reached = edge.flatMap(([x, z]) => SIDES.map(([dx, dz]) => [x + dx, z + dz]));
    edge = reached.filter(([x, z]) => !isSolid(x, z) && !steps.has(`${x},${z}`));
    for (const cell of edge) {
      steps.set(cell.join(), next);
    }
  }
  return steps;
}

const pool = spread();

/** As `getCornerSteps` wants it: 0 for air and -1 for a solid block. */
export function getSteps(x, y, z) {
  if (y === 1) {
    if (x === 0 && z === 0) return SOURCE_STEPS;
    return Math.abs(x) + Math.abs(z) === 1 ? SOURCE_STEPS - 1 : 0;
  }
  return isSolid(x, z) ? -1 : (pool.get(`${x},${z}`) ?? 0);
}

export const isAboveWater = (x, y, z) => y === 1 && getSteps(x, 0, z) > 0;

const range = Array.from({ length: RADIUS * 2 - 1 }, (_, index) => index + 1 - RADIUS);
/** All cells with water, as [x, y, z]. */
export const CELLS = [0, 1].flatMap((y) => range.flatMap((x) => range.map((z) => [x, y, z]))).filter((cell) => getSteps(...cell) > 0);
