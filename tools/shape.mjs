// Turns four corner heights into cubes whose top is sheared instead of rotated.
// Corners are in world order NW, NE, SE, SW and count ninths of a block.

import { COVERED, FALLING_STEPS } from "../behavior_pack/scripts/heights.js";

/** The block is modelled this many times too flat and stretched back by its transformation. */
export const STRETCH = 8;
export const PIXELS_PER_STEP = 16 / 9;

// A film of zero height would lie in the same plane as the floor
const THINNEST = 0.4;
const BED_HEIGHT = 0.15;
// A slanted side reaches further down than its cell, into the side of the cell below.
// It sits this far behind it. With a sixth of this the two flickered in the game.
const SLANT_INSET = 0.125;
// Nothing but sides may show in the step this makes, or it looks like a line. So a
// slanted side goes on a bit below the cell even where it is highest.
const SLANT_DEPTH_BELOW = 1;
const HIDDEN_TRIM = 0.15;
// A bit more than the trim, so that no crack stays open beside the slanted planes
const FOLD_END_SIZE = 0.25;
const BED_INSET = 0.3;
// Steeper sides are made of two parts, or the model would get too tall
const STEEPEST_PART = 8;

/**
 * The game lights a face by the block that its middle is in. With a low corner near the
 * floor, going on below would move the middle into the ground and turn the side black.
 */
const getDepthBelow = (lowest) => Math.min(Math.max(lowest - THINNEST, 0), SLANT_DEPTH_BELOW);

const toDegrees = (radians) => (radians * 180) / Math.PI;
export const toPixels = (step) => Math.max(Math.min(step, FALLING_STEPS) * PIXELS_PER_STEP, THINNEST);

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

/**
 * A plane with the given height in the middle, rising by `east` and `south` pixels across
 * the block. It ends a bit earlier at the sides in `hidden`.
 */
function topPlane(middle, east, south, material, hidden = "") {
  const z = Math.atan(east / STRETCH / 16);
  const x = Math.atan((-south / STRETCH / 16) * Math.cos(z));
  const [lengthX, lengthZ] = [1 / Math.cos(z), 1 / Math.cos(x)];
  const y = flatten(middle);
  const trim = (side) => (hidden.includes(side) ? HIDDEN_TRIM : 0);
  const [west, eastEnd, north, southEnd] = [trim("W"), 16 - trim("E"), trim("N"), 16 - trim("S")];
  const place = (position, length) => 8 + (position - 8) * length;
  return cube([place(west, lengthX), y, place(north, lengthZ)], [place(eastEnd, lengthX), y, place(southEnd, lengthZ)], "up", topPicture(west, north, eastEnd, southEnd, material), {
    pivot: [8, y, 8], x: toDegrees(x), z: toDegrees(z),
  });
}

const topPicture = (x0, z0, x1, z1, material) => ({ uv: [x1, z1], uv_size: [x0 - x1, z0 - z1], material_instance: material });

/** Fills a corner at an end of the fold, where both planes are trimmed. */
function foldEnd(x, z, height, material) {
  const [x0, z0] = [x, z].map((position) => (position === 0 ? 0 : 16 - FOLD_END_SIZE));
  const [x1, z1] = [x0 + FOLD_END_SIZE, z0 + FOLD_END_SIZE];
  const y = flatten(height);
  return cube([x0, y, z0], [x1, y, z1], "up", topPicture(x0, z0, x1, z1, material));
}

/**
 * Four corners rarely lie in one plane. Folding along the lower diagonal makes a
 * valley, and the higher of two overlapping planes is exactly that valley. The lower one
 * would stick out below the edge, in front of a slanted side, so it is trimmed there.
 */
function topPlanes([nw, ne, se, sw]) {
  // Turns are chosen so that a slope falls to the north, which is where the picture moves
  const material = nw === ne && ne === se && se === sw ? "*" : "top_flow";
  if (Math.abs(nw + se - ne - sw) < 1e-6) {
    return [topPlane((nw + se) / 2, ne - nw, sw - nw, material)];
  }
  if (nw + se < ne + sw) {
    const middle = (nw + se) / 2;
    return [topPlane(middle, ne - nw, se - ne, material, "SW"), topPlane(middle, se - sw, sw - nw, material, "NE"), foldEnd(0, 0, nw, material), foldEnd(16, 16, se, material)];
  }
  const middle = (ne + sw) / 2;
  return [topPlane(middle, ne - nw, sw - nw, material, "SE"), topPlane(middle, se - sw, se - ne, material, "NW"), foldEnd(16, 0, ne, material), foldEnd(0, 16, sw, material)];
}

/** One side. Its picture is slanted like the surface, so a single face can end at both. */
function sideFaces(face, low, high) {
  const alongX = face === "north" || face === "south";
  const isFarSide = face === "south" || face === "east";
  const at = (inset) => (isFarSide ? 16 - inset : inset);
  const box = (inset, from, to, y0, y1) =>
    alongX ? [[from, y0, at(inset)], [to, y1, at(inset)]] : [[at(inset), y0, from], [at(inset), y1, to]];
  // Seen from outside, the picture runs against the coordinate on two of the sides
  const isMirrored = face === "north" || face === "east";
  const material = alongX ? "side_north_south" : "side_west_east";
  // Upside down, so that the picture moves down
  const uv = (from, to, height) => ({ uv: [isMirrored ? 16 - to : from, height], uv_size: [to - from, -height], material_instance: material });

  // `low` and `high` are the heights at the smaller and the larger coordinate
  if (low === high) {
    return [cube(...box(0, 0, 16, flatten(0), flatten(high)), face, uv(0, 16, high))];
  }
  const slope = (high - low) / 16;
  const angle = Math.atan(slope / STRETCH);
  // Turning around x lifts the north end, around z the east end
  const turn = alongX ? { x: 0, z: toDegrees(angle) } : { x: -toDegrees(angle), z: 0 };
  const parts = Math.abs(high - low) > STEEPEST_PART ? 2 : 1;
  const width = 16 / parts;
  const slants = Array.from({ length: parts }, (_, part) => {
    const [from, to] = [part * width, (part + 1) * width];
    const [start, end] = [low + slope * from, low + slope * to];
    const [center, middle] = [(from + to) / 2, flatten((start + end) / 2)];
    const height = Math.max(start, end);
    const half = width / 2 / Math.cos(angle);
    // The ends lean a little. The lower one would leave a gap at the floor
    const lean = (Math.min(start, end) / STRETCH) * Math.abs(Math.tan(angle));
    const [first, last] = [center - half - (slope > 0 ? lean : 0), center + half + (slope < 0 ? lean : 0)];
    // The two sides at an outer corner have to end where they meet
    const [firstInset, lastInset] = [part === 0 ? SLANT_INSET : 0, part === parts - 1 ? SLANT_INSET : 0];
    const depthBelow = getDepthBelow(Math.min(start, end));
    const thickness = ((height + depthBelow) / STRETCH) * Math.cos(angle);
    const pictureTop = Math.min(height + depthBelow, 16);
    const pivot = alongX ? [center, middle, at(SLANT_INSET)] : [at(SLANT_INSET), middle, center];
    return cube(...box(SLANT_INSET, first + firstInset, last - lastInset, middle - thickness, middle), face, uv(from, to, pictureTop), { pivot, ...turn });
  });
  const ends = [[0, low], [16, high]].map(([position, height]) => sideEnd(face, position, height, material));
  return [...slants, ...ends];
}

/**
 * Leads from the end of a slanted side to the edge of the cell, where the next side starts.
 * It has the brightness of its side, so neither this nor the step can be told apart from it.
 */
function sideEnd(face, position, height, material) {
  const alongX = face === "north" || face === "south";
  const edge = face === "south" || face === "east" ? 16 : 0;
  const toCenter = (value) => (value === 0 ? 1 : -1);
  const middle = (value) => value + (toCenter(value) * SLANT_INSET) / 2;
  const [x, z] = alongX ? [middle(position), middle(edge)] : [middle(edge), middle(position)];
  const depthBelow = getDepthBelow(height);
  const [y0, y1] = [flatten(-depthBelow), flatten(height)];
  const half = SLANT_INSET / Math.SQRT2;
  const corners = alongX ? [[x - half, y0, z], [x + half, y1, z]] : [[x, y0, z - half], [x, y1, z + half]];
  const pictureTop = Math.min(height + depthBelow, 16);
  // The column of the picture that the side ends with
  const isMirrored = face === "north" || face === "east";
  const column = (position === 0) === isMirrored ? 16 - SLANT_INSET : 0;
  const result = cube(...corners, face, { uv: [column, pictureTop], uv_size: [SLANT_INSET, -pictureTop], material_instance: material });
  // The diagonal of the cell that runs through this corner
  const isMainDiagonal = position === edge;
  result.pivot = [8 - x, 0, z - 8];
  result.rotation = [0, isMainDiagonal === alongX ? 45 : -45, 0];
  return result;
}

export function buildBones(corners) {
  const heights = corners.map(toPixels);
  const [nw, ne, se, sw] = heights;
  return [
    ...(corners.every((corner) => corner === COVERED) ? [] : [{ name: "top", cubes: topPlanes(heights) }]),
    { name: "north", cubes: sideFaces("north", nw, ne) },
    { name: "south", cubes: sideFaces("south", sw, se) },
    { name: "west", cubes: sideFaces("west", nw, sw) },
    { name: "east", cubes: sideFaces("east", ne, se) },
    // Hidden below the surface. When neighbours change one frame apart, it is seen through
    // the gap in place of the floor.
    { name: "bed", cubes: [cube([BED_INSET, flatten(BED_HEIGHT), BED_INSET], [16 - BED_INSET, flatten(BED_HEIGHT), 16 - BED_INSET], "up", { uv: [16, 16], uv_size: [-16, -16] })] },
    { name: "bottom", cubes: [cube([0, flatten(0.01), 0], [16, flatten(0.01), 16], "down", { uv: [0, 0], uv_size: [16, 16] })] },
  ];
}
