// Turns four corner heights into cubes whose top is sheared instead of rotated.
// Corners are in world order NW, NE, SE, SW and count ninths of a block.

/** The block is modelled this many times too flat and stretched back by its transformation. */
export const STRETCH = 8;
export const PIXELS_PER_STEP = 16 / 9;

// A film of zero height would lie in the same plane as the floor
const THINNEST = 0.15;
// Side faces sit slightly inside the cell, the sheared strip in front of the
// rectangle, so that no two faces share a plane
const STRIP_INSET = 0.02;
const RECTANGLE_INSET = 0.04;
const STRIP_OVERLAP = 0.05;

const toDegrees = (radians) => (radians * 180) / Math.PI;
export const toPixels = (step) => Math.max(step * PIXELS_PER_STEP, THINNEST);

/** Scaling happens around the centre of the block, 8 pixels up. */
const flatten = (y) => 8 + (y - 8) / STRETCH;

/** Model files count x to the west, so a world box is mirrored when it is written. */
function cube([x0, y0, z0], [x1, y1, z1], face, uv, turn) {
  const result = { origin: [8 - x1, y0, z0 - 8], size: [x1 - x0, y1 - y0, z1 - z0], uv: { [face]: uv } };
  if (turn) {
    result.pivot = [8 - turn.pivot[0], turn.pivot[1], turn.pivot[2] - 8];
    result.rotation = [-turn.x, 0, turn.z];
  }
  return result;
}

/** A plane with the given height in the middle, rising by `east` and `south` pixels across the block. */
function topPlane(middle, east, south) {
  const z = Math.atan(east / STRETCH / 16);
  const x = Math.atan((-south / STRETCH / 16) * Math.cos(z));
  const [halfX, halfZ] = [8 / Math.cos(z), 8 / Math.cos(x)];
  const y = flatten(middle);
  return cube([8 - halfX, y, 8 - halfZ], [8 + halfX, y, 8 + halfZ], "up", { uv: [16, 16], uv_size: [-16, -16] }, {
    pivot: [8, y, 8], x: toDegrees(x), z: toDegrees(z),
  });
}

/**
 * Four corners rarely lie in one plane. Folding along the lower diagonal makes a
 * valley, and the higher of two overlapping planes is exactly that valley.
 */
function topPlanes([nw, ne, se, sw]) {
  if (Math.abs(nw + se - ne - sw) < 1e-6) {
    return [topPlane((nw + se) / 2, ne - nw, sw - nw)];
  }
  if (nw + se < ne + sw) {
    const middle = (nw + se) / 2;
    return [topPlane(middle, ne - nw, se - ne), topPlane(middle, se - sw, sw - nw)];
  }
  const middle = (ne + sw) / 2;
  return [topPlane(middle, ne - nw, sw - nw), topPlane(middle, se - sw, se - ne)];
}

/** One side as a rectangle up to its lower corner plus a sheared strip above it. */
function sideFaces(face, low, high) {
  const alongX = face === "north" || face === "south";
  const outward = face === "south" || face === "east" ? 1 : -1;
  const at = (inset) => (outward === 1 ? 16 - inset : inset);
  const uv = (bottom, top) => ({ uv: [0, 16 - top], uv_size: [16, top - bottom] });
  const box = (inset, from, to, y0, y1) =>
    alongX ? [[from, y0, at(inset)], [to, y1, at(inset)]] : [[at(inset), y0, from], [at(inset), y1, to]];

  // `low` and `high` are the heights at the smaller and the larger coordinate
  const bottom = Math.min(low, high);
  const drop = Math.abs(high - low);
  const cubes = [cube(...box(RECTANGLE_INSET, 0, 16, flatten(0), flatten(bottom)), face, uv(0, bottom))];
  if (drop > 0) {
    const angle = Math.atan((high - low) / STRETCH / 16);
    const middle = flatten((low + high) / 2);
    const thickness = (drop + STRIP_OVERLAP) / STRETCH / Math.cos(angle);
    const half = 8 / Math.cos(angle);
    const pivot = alongX ? [8, middle, at(STRIP_INSET)] : [at(STRIP_INSET), middle, 8];
    // Turning around x lifts the north end, around z the east end
    const turn = alongX ? { x: 0, z: toDegrees(angle) } : { x: -toDegrees(angle), z: 0 };
    cubes.push(cube(...box(STRIP_INSET, 8 - half, 8 + half, middle - thickness, middle), face, uv(bottom, bottom + drop), { pivot, ...turn }));
  }
  return cubes;
}

export function buildBones(corners) {
  const heights = corners.map(toPixels);
  const [nw, ne, se, sw] = heights;
  return [
    { name: "top", cubes: topPlanes(heights) },
    { name: "north", cubes: sideFaces("north", nw, ne) },
    { name: "south", cubes: sideFaces("south", sw, se) },
    { name: "west", cubes: sideFaces("west", nw, sw) },
    { name: "east", cubes: sideFaces("east", ne, se) },
    { name: "bottom", cubes: [cube([0, flatten(0.01), 0], [16, flatten(0.01), 16], "down", { uv: [0, 0], uv_size: [16, 16] })] },
  ];
}
