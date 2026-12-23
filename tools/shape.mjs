// Turns four corner heights into cubes whose top is sheared instead of rotated.
// Corners are in world order NW, NE, SE, SW and count ninths of a block.

/** The block is modelled this many times too flat and stretched back by its transformation. */
export const STRETCH = 8;

// Hidden below the floor, a side would turn black
const THINNEST = 0.4;
// A slanted side reaches further down than its cell, into the side of the cell below.
// It sits this far behind it. With a sixth of this the two flickered in the game.
const SLANT_INSET = 0.125;
// Nothing but sides may show in the step this makes, or it looks like a line. So a
// slanted side goes on a bit below the cell even where it is highest.
const SLANT_DEPTH_BELOW = 1;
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
export const toDegrees = (radians) => (radians * 180) / Math.PI;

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

export const topUv = (x0, z0, x1, z1, material) => ({ uv: [x1, z1], uv_size: [x0 - x1, z0 - z1], material_instance: material });

/** The three angles of a model file, from where the turn takes the directions x, y and z. */
export const toAngles = ([right, up, back], [, , upBack], [, , southBack]) => ({
  x: toDegrees(Math.atan2(upBack, southBack)),
  y: toDegrees(Math.asin(-back)),
  z: toDegrees(Math.atan2(up, right)),
});
export const cross = ([ax, ay, az], [bx, by, bz]) => [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx];
export const normalize = (vector) => vector.map((value) => value / Math.hypot(...vector));

/** The part of the turned face, from -1 to 1, that lies on the visible half of a folded plane. */
export function getPatternPart(hidden, isToEast) {
  const halves = isToEast
    ? { SW: [-1, 1, -1, 0], NE: [-1, 1, 0, 1], SE: [-1, 0, -1, 1], NW: [0, 1, -1, 1] }
    : { SW: [0, 1, -1, 1], NE: [-1, 0, -1, 1], SE: [-1, 1, -1, 0], NW: [-1, 1, 0, 1] };
  return halves[hidden] ?? [-1, 1, -1, 1];
}

/**
 * Four corners rarely lie in one plane. Folding along the lower diagonal makes a
 * valley, and the higher of two overlapping planes is exactly that valley. The lower one
 * is hidden towards a corner.
 */
export function findPlanes([nw, ne, se, sw]) {
  if (Math.abs(nw + se - ne - sw) < 1e-6) {
    return { planes: [{ middle: (nw + se) / 2, east: ne - nw, south: sw - nw }] };
  }
  if (nw + se < ne + sw) {
    const middle = (nw + se) / 2;
    return {
      planes: [{ middle, east: ne - nw, south: se - ne, hidden: "SW" }, { middle, east: se - sw, south: sw - nw, hidden: "NE" }],
    };
  }
  const middle = (ne + sw) / 2;
  return {
    planes: [{ middle, east: ne - nw, south: sw - nw, hidden: "SE" }, { middle, east: se - sw, south: se - ne, hidden: "NW" }],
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
