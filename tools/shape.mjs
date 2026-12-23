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

/**
 * How many pixels of the diagonal picture lie across the diagonal of a block. With eleven
 * to each side they are as big as the others within 3 percent, and lanes go on in the next block.
 */
export const DIAGONAL_PIXELS = 22;
export const DIAGONAL_PICTURE_SIZE = 32;
// The outermost pixels are cut by the edge of the block and left to the surface below. With
// them the model would be longer than the 30 pixels that the game allows.
const USED_DIAGONAL_PIXELS = DIAGONAL_PIXELS - 2;
/** The surface below the pattern shows the pixels that the edge cuts, and has one for each. */
export const EDGE_PIXELS = DIAGONAL_PIXELS / 2;
const DIAGONAL_LIFT = 0.15;
/** Where in the edge picture the pixels of each side are, two wide. Those of W and E run down. */
export const EDGE_STRIPS = { N: 12, S: 14, W: 12, E: 14 };
const STRIP_WIDTH = 16 / EDGE_PIXELS;
// At the edge just below the pattern, and at the other side down on the surface
const STRIP_LIFT = 0.13;

export const toDegrees = (radians) => (radians * 180) / Math.PI;
export const toPixels = (step) => Math.max(Math.min(step, FALLING_STEPS) * PIXELS_PER_STEP, THINNEST);

/** Scaling happens around the centre of the block, 8 pixels up. */
export const flatten = (y) => 8 + (y - 8) / STRETCH;

/** Model files count x to the west, so a world box is mirrored when it is written. */
export function cube([x0, y0, z0], [x1, y1, z1], face, uv, turn) {
  const result = { origin: [8 - x1, y0, z0 - 8], size: [x1 - x0, y1 - y0, z1 - z0], uv: { [face]: uv } };
  if (turn) {
    result.pivot = [8 - turn.pivot[0], turn.pivot[1], turn.pivot[2] - 8];
    result.rotation = [-turn.x, -(turn.y ?? 0), turn.z];
  }
  return result;
}

/** The turn that makes the model rise by `east` and `south` pixels across the block. */
export function getTilt(east, south) {
  const z = Math.atan(east / STRETCH / 16);
  return { x: Math.atan((-south / STRETCH / 16) * Math.cos(z)), z };
}

/** The part of a plane between two corners, seen from above. */
export function planePart({ middle, east, south }, [west, north, eastEnd, southEnd], uv) {
  const { x, z } = getTilt(east, south);
  const [lengthX, lengthZ] = [1 / Math.cos(z), 1 / Math.cos(x)];
  const y = flatten(middle);
  const place = (position, length) => 8 + (position - 8) * length;
  return cube([place(west, lengthX), y, place(north, lengthZ)], [place(eastEnd, lengthX), y, place(southEnd, lengthZ)], "up", uv, {
    pivot: [8, y, 8], x: toDegrees(x), z: toDegrees(z),
  });
}

/**
 * A plane with the given height in the middle, rising by `east` and `south` pixels across
 * the block. It ends a bit earlier at the sides in `hidden`.
 */
function topPlane(plane, material) {
  const trim = (side) => (plane.hidden?.includes(side) ? HIDDEN_TRIM : 0);
  const area = [trim("W"), trim("N"), 16 - trim("E"), 16 - trim("S")];
  return planePart(plane, area, blockUv(...area, material));
}

/**
 * Closes one side of the block, where its edge cuts through the pixels of the pattern. Each
 * strip goes down towards the middle, so where two of them overlap in a corner, the higher
 * one is that of the nearer side.
 */
function edgeStrip({ middle, east, south }, side, material) {
  const drop = STRIP_LIFT / STRIP_WIDTH;
  const isNorthOrSouth = side === "N" || side === "S";
  const inward = side === "N" || side === "W" ? 1 : -1;
  const plane = {
    middle: middle + STRIP_LIFT - 8 * drop,
    east: east - (isNorthOrSouth ? 0 : inward * 16 * drop),
    south: south - (isNorthOrSouth ? inward * 16 * drop : 0),
  };
  const [from, to] = inward === 1 ? [0, STRIP_WIDTH] : [16 - STRIP_WIDTH, 16];
  // On a folded top, the end would stick out in front of the side around the corner
  const [start, end] = [HIDDEN_TRIM, 16 - HIDDEN_TRIM];
  const [pictureStart, pictureEnd] = [start, end].map((position) => position * EDGE_PICTURE_PART);
  // Not up to the border of the two pixels, or the ones beside them would show
  const [pictureFrom, pictureTo] = [EDGE_STRIPS[side] + 0.5, EDGE_STRIPS[side] + 1.5];
  return isNorthOrSouth
    ? planePart(plane, [start, from, end, to], topUv(pictureStart, pictureFrom, pictureEnd, pictureTo, material))
    : planePart(plane, [from, start, to, end], topUv(pictureFrom, pictureStart, pictureTo, pictureEnd, material));
}

/** Every side belongs to the plane that is not hidden there. */
const edgeStrips = (planes, material) =>
  planes.flatMap((plane) => [..."NESW"].filter((side) => !plane.hidden?.includes(side)).map((side) => edgeStrip(plane, side, material)));

/** The part of the picture that a whole block shows, where that is not all of it. */
const EDGE_PICTURE_PART = EDGE_PIXELS / 16;
const PICTURE_PARTS = { top_edge_to_east: EDGE_PICTURE_PART, top_edge_to_west: EDGE_PICTURE_PART };

export const topUv = (x0, z0, x1, z1, material) => ({ uv: [x1, z1], uv_size: [x0 - x1, z0 - z1], material_instance: material });

/** For a face that lies in line with the block. */
const blockUv = (x0, z0, x1, z1, material) => topUv(...[x0, z0, x1, z1].map((position) => position * (PICTURE_PARTS[material] ?? 1)), material);

/** Turning by `yaw` first and by the tilt after that, as the three angles of a model file. */
export function combineTurns(yaw, { x, z }) {
  const [sinX, cosX, sinY, cosY, sinZ, cosZ] = [x, yaw, z].flatMap((angle) => [Math.sin(angle), Math.cos(angle)]);
  // The first column and the last row of the product of the three rotations
  const [right, up, back] = [cosZ * cosY - sinZ * sinX * sinY, sinZ * cosY + cosZ * sinX * sinY, -cosX * sinY];
  return toAngles([right, up, back], [0, 0, sinX], [0, 0, cosX * cosY]);
}

/** The three angles of a model file, from where the turn takes the directions x, y and z. */
export const toAngles = ([right, up, back], [, , upBack], [, , southBack]) => ({
  x: toDegrees(Math.atan2(upBack, southBack)),
  y: toDegrees(Math.asin(-back)),
  z: toDegrees(Math.atan2(up, right)),
});
export const cross = ([ax, ay, az], [bx, by, bz]) => [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx];
export const normalize = (vector) => vector.map((value) => value / Math.hypot(...vector));

/**
 * The moving pattern on a face that is itself turned by 45 degrees. A model can turn a
 * picture by 90 degrees only, and turned pixels in a finer picture stop moving a few blocks
 * away. The face is larger than the block; its picture is transparent out there.
 */
function diagonalPattern({ middle, east, south, hidden = "" }, isToEast) {
  const y = flatten(middle + DIAGONAL_LIFT);
  // Half the way across, seen from the middle of the turned face. The fold runs through there.
  const [firstX, lastX, firstZ, lastZ] = getPatternPart(hidden, isToEast);
  const usedPart = USED_DIAGONAL_PIXELS / DIAGONAL_PIXELS;
  const reach = 8 * Math.SQRT2 * usedPart;
  const toPicture = (position) => ((position * usedPart + 1) / 2) * DIAGONAL_PIXELS * (16 / DIAGONAL_PICTURE_SIZE);
  return cube(
    [8 + firstX * reach, y, 8 + firstZ * reach], [8 + lastX * reach, y, 8 + lastZ * reach], "up",
    topUv(...[firstX, firstZ, lastX, lastZ].map(toPicture), "top_flow_diagonal"),
    { pivot: [8, y, 8], ...combineTurns(isToEast ? -Math.PI / 4 : Math.PI / 4, getTilt(east, south)) },
  );
}

/** The part of the turned face, from -1 to 1, that lies on the visible half of a folded plane. */
export function getPatternPart(hidden, isToEast) {
  const halves = isToEast
    ? { SW: [-1, 1, -1, 0], NE: [-1, 1, 0, 1], SE: [-1, 0, -1, 1], NW: [0, 1, -1, 1] }
    : { SW: [0, 1, -1, 1], NE: [-1, 0, -1, 1], SE: [-1, 1, -1, 0], NW: [-1, 1, 0, 1] };
  return halves[hidden] ?? [-1, 1, -1, 1];
}

/** Fills a corner at an end of the fold, where both planes are trimmed. */
function foldEnd(x, z, height, material) {
  const [x0, z0] = [x, z].map((position) => (position === 0 ? 0 : 16 - FOLD_END_SIZE));
  const [x1, z1] = [x0 + FOLD_END_SIZE, z0 + FOLD_END_SIZE];
  const y = flatten(height);
  return cube([x0, y, z0], [x1, y, z1], "up", blockUv(x0, z0, x1, z1, material));
}

/**
 * Four corners rarely lie in one plane. Folding along the lower diagonal makes a
 * valley, and the higher of two overlapping planes is exactly that valley. The lower one
 * would stick out below the edge, in front of a slanted side, so it is trimmed there.
 */
export function findPlanes([nw, ne, se, sw]) {
  if (Math.abs(nw + se - ne - sw) < 1e-6) {
    return { planes: [{ middle: (nw + se) / 2, east: ne - nw, south: sw - nw }], foldEnds: [] };
  }
  if (nw + se < ne + sw) {
    const middle = (nw + se) / 2;
    return {
      planes: [{ middle, east: ne - nw, south: se - ne, hidden: "SW" }, { middle, east: se - sw, south: sw - nw, hidden: "NE" }],
      foldEnds: [[0, 0, nw], [16, 16, se]],
    };
  }
  const middle = (ne + sw) / 2;
  return {
    planes: [{ middle, east: ne - nw, south: sw - nw, hidden: "SE" }, { middle, east: se - sw, south: se - ne, hidden: "NW" }],
    foldEnds: [[16, 0, ne], [0, 16, sw]],
  };
}

/**
 * Which way the picture has to move. Turns are chosen so that the way down leads to the
 * north, give or take 45 degrees.
 */
export function findFlowDirection([nw, ne, se, sw]) {
  // Whole steps, so that level is exactly 0
  const [north, east] = [se + sw - nw - ne, nw + sw - ne - se];
  if (north === 0 && east === 0) return "none";
  if (Math.abs(east) <= north * Math.tan(Math.PI / 8)) return "straight";
  return east > 0 ? "east" : "west";
}

/** The surface with a picture that moves downhill, to the nearest of eight directions. */
function topFaces(corners) {
  const { planes, foldEnds } = findPlanes(corners.map(toPixels));
  const cover = (material) => [...planes.map((plane) => topPlane(plane, material)), ...foldEnds.map((end) => foldEnd(...end, material))];
  const direction = findFlowDirection(corners);
  if (direction === "none") return cover("*");
  if (direction === "straight") return cover("top_flow");
  const edge = `top_edge_to_${direction}`;
  return [...cover(edge), ...edgeStrips(planes, edge), ...planes.map((plane) => diagonalPattern(plane, direction === "east"))];
}

/** One side. Its picture is slanted like the surface, so a single face can end at both. */
export function sideFaces(face, low, high) {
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
    ...(corners.every((corner) => corner === COVERED) ? [] : [{ name: "top", cubes: topFaces(corners) }]),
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
