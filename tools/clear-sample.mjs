// Translucent samples: the same water with its top made in several ways, to compare them.
// No two faces may cover each other, or the water would look darker there. Where sheared faces
// cannot help but overlap, the picture cuts them. Moving pictures that are finer than the
// others stop a few blocks away, so only still ones can cut in fine pixels.
import { COVERED, getCornerSteps, toSteadyPixels } from "../behavior_pack/scripts/heights.js";
import { CELLS, getSteps, isAboveWater } from "../behavior_pack/scripts/clear-scene.js";
import { cross, cube, DIAGONAL_PICTURE_SIZE, DIAGONAL_PIXELS, findFlowDirection, findPlanes, flatten, getPatternPart, normalize, planePart, sideFaces, STRETCH, toAngles, toDegrees, topUv } from "./shape.mjs";

const VALUES_PER_STATE = 16;
// The game sorts faces by their middle, rounded to half a pixel, and not at all by height
// when they are in a chunk further away. So nobody knows whether a pattern that lies on the
// water is drawn first. With one colour for both, the result is the same: it is just denser.
const WATER = [58, 136, 206];
const WATER_ALPHA = 140;
const PATTERN_ALPHA = 153;
const LINE_ALPHA = 54;
// Where water and pattern are one picture, they may have any colours
const FREE_WATER = [48, 118, 190];
const FREE_LINE = [58, 130, 200];
const FREE_PATTERN = [120, 190, 232];
const FREE_WATER_ALPHA = 165;
const FREE_PATTERN_ALPHA = 200;
export const CUT_SIZE = 128;
const PATTERN_LIFT = 0.15;
// A lane runs through the middle, so that every pixel belongs to exactly one block
const LANES = DIAGONAL_PIXELS - 1;
const ROWS = DIAGONAL_PIXELS - 2;
const LANE_WIDTH = (16 * Math.SQRT2) / DIAGONAL_PIXELS;
/** In lanes. The narrower, the smoother is the edge of the block, but the more faces it takes. */
const STRIP_WIDTH = 0.5;
const STRIP_PICTURE_MIDDLE = DIAGONAL_PICTURE_SIZE / 2;
/** Pixels of the still picture for each of the moving one that it surrounds. */
const RIM_DETAIL = 8;

/** Which pixels of a whole top are left when the plane is hidden towards a corner. */
const KEEPS = {
  SW: (x, y) => x >= y,
  NE: (x, y) => x < y,
  SE: (x, y, size) => x + y < size,
  NW: (x, y, size) => x + y >= size,
};
/** The part of a slanted side that ends at the cell below, named after its higher end. */
export const WEDGES = {
  right: (x, y) => x >= y,
  left: (x, y, size) => x + y < size,
};
export const BRIGHTNESS = { light: 0.8, dark: 0.6 };

export const cut = (color, alpha, keeps) => (x, y) => [...color, keeps(x, y, CUT_SIZE) ? alpha : 0];

/** How dense the pattern is where an opaque picture has a lighter colour. */
function getPatternAlpha([red]) {
  if (red >= 120) return PATTERN_ALPHA;
  return red > 48 ? LINE_ALPHA : 0;
}

/** Water and pattern in one picture, as if both were drawn on top of each other. */
const makeClear = (paint, brightness = 1) => (...position) => {
  const light = (1 - WATER_ALPHA / 255) * (1 - getPatternAlpha(paint(...position)) / 255);
  return [...dim(WATER, brightness), Math.round((1 - light) * 255)];
};
export const dim = (color, brightness) => color.map((value) => Math.round(value * brightness));

/** Only the pattern of the flow: the water shows through everywhere else. */
const paintStream = (paintFlow, keeps = () => true) => (x, y, frame) =>
  [...WATER, keeps(x, y, 16) ? getPatternAlpha(paintFlow(x, y, frame)) : 0];

/** One picture with the colours as they are. */
const addAlpha = ([red, green, blue], brightness = 1) => [...dim([red, green, blue], brightness), red >= FREE_PATTERN[0] ? FREE_PATTERN_ALPHA : FREE_WATER_ALPHA];
const paintOne = (paint, hidden) => (x, y, frame) => {
  const [red, green, blue, alpha] = addAlpha(paint(x, y, frame));
  const part = hidden ? getFoldPart(hidden, x + 0.5 - 8, y + 0.5 - 8, COARSE_FOLD_FADE) : 1;
  return [red, green, blue, fadeAlpha(alpha, part)];
};
/** In pixels of the block. Any less, and the two halves only meet along the stairs of the pixels. */
export const COARSE_FOLD_FADE = 2;

export const wrap = (value, length) => ((value % length) + length) % length;

const getLane = (across) => wrap(across + 3, DIAGONAL_PIXELS / 2);
const isLine = (lane) => lane === 0 || lane === 5;

/**
 * The lanes on a face that is turned by 45 degrees. `across` counts pixels from the middle of
 * the block and is whole in the middle of a lane, `along` is a half in the middle of a pixel.
 */
function getLanePart(across, along, frame) {
  const period = DIAGONAL_PIXELS / 2;
  const lane = getLane(across);
  const row = wrap(along - 0.5 + ROWS / 2 + frame, period);
  const start = (lane * 4) % period;
  if (lane !== 3 && lane !== 7 && (row === start || row === (start + 1) % period)) return "pattern";
  return isLine(lane) ? "line" : "water";
}
const LANE_COLORS = { pattern: FREE_PATTERN, line: FREE_LINE, water: FREE_WATER };
const LANE_ALPHAS = { pattern: PATTERN_ALPHA, line: LINE_ALPHA, water: 0 };

/** How far a pixel of the turned face reaches from the middle; the block ends at half its pixels. */
const isMiddleInBlock = (across, along) => Math.abs(across) + Math.abs(along) < DIAGONAL_PIXELS / 2;
const isWhollyInBlock = (across, along) => Math.abs(across) + Math.abs(along) + 1 <= DIAGONAL_PIXELS / 2;
/** Up to where the picture around the whole pixels is all there, across, along and along both. */
const RIM = { across: DIAGONAL_PIXELS / 2 - 1.5, along: DIAGONAL_PIXELS / 2 - 1, both: DIAGONAL_PIXELS / 2 - 0.5 };
/**
 * Where it is gone, which is also where the face ends. The game seems to round positions to
 * as much as 1/4 pixel. So every corner is a multiple of that away from the middle of the
 * block, this far in one direction and this far in the other, and the face stays in place.
 */
const [FAR_CORNER, NEAR_CORNER] = [14.75, 0.25];
const RIM_END = {
  across: (FAR_CORNER - NEAR_CORNER) / Math.SQRT2 / LANE_WIDTH,
  along: (FAR_CORNER + NEAR_CORNER) / Math.SQRT2 / LANE_WIDTH,
  both: DIAGONAL_PIXELS / 2,
};

/** From a pixel of the turned picture to its place on the face. */
const toLane = (paint) => (x, y, frame) => paint(x - (LANES - 1) / 2, y + 0.5 - ROWS / 2, frame);
/** The same with the middle of the face in the middle of the picture. */
const toMiddleOfPicture = (paint) => (x, y, frame) => paint(x - STRIP_PICTURE_MIDDLE, y + 0.5 - STRIP_PICTURE_MIDDLE, frame);
const paintPattern = toLane((across, along, frame) => {
  const alpha = isMiddleInBlock(across, along) ? LANE_ALPHAS[getLanePart(across, along, frame)] : 0;
  return [...WATER, alpha];
});
const paintLanes = (isShown) => (across, along, frame) => {
  const color = addAlpha(LANE_COLORS[getLanePart(across, along, frame)]);
  return isShown(across, along) ? color : [...color.slice(0, 3), 0];
};

/**
 * Around the whole pixels lies a still picture, on a face with the same corners, so that no
 * gap can open between the two. It fades into an upright face that ends with the block. Those
 * two have different corners, which the game rounds: where one just ended at the other, there
 * was a line. This is the part of the water that the turned one of them shows.
 */
function getRimPart(across, along) {
  const [x, y] = [Math.abs(across), Math.abs(along)];
  const parts = Object.entries({ across: x, along: y, both: x + y }).map(([name, reached]) => (RIM_END[name] - reached) / (RIM_END[name] - RIM[name]));
  return Math.min(Math.max(Math.min(...parts), 0), 1);
}
/** Two faces on top of each other let through as much light as one if their parts add up to 1. */
export const fadeAlpha = (alpha, part) => Math.round((1 - (1 - alpha / 255) ** part) * 255);
const getFadedAlpha = (part) => fadeAlpha(FREE_WATER_ALPHA, part);
/** In pixels of the block. */
const FOLD_FADE = 0.4;
const getStillLane = (across) => (isLine(getLane(across)) ? FREE_LINE : FREE_WATER);

/** Only the lines go on outside of the whole pixels, as they do not move. */
const paintRim = (x, y) => {
  const [across, along] = [(x + 0.5) / RIM_DETAIL - 0.5 - STRIP_PICTURE_MIDDLE, (y + 0.5) / RIM_DETAIL - STRIP_PICTURE_MIDDLE];
  const lane = Math.round(across);
  const isOpen = !isWhollyInBlock(lane, Math.floor(along) + 0.5);
  return [...getStillLane(lane), isOpen ? getFadedAlpha(getRimPart(across, along)) : 0];
};
/**
 * At a fold, the two halves fade into each other as well. Cut along the pixels, one would end
 * a bit before the fold and the other behind it, at different heights: a hole seen from the side.
 */
export function getFoldPart(hidden, east, south, fade) {
  const [toSouth, toEast] = [hidden.includes("N") ? 1 : -1, hidden.includes("W") ? 1 : -1];
  const distance = (toSouth * south + toEast * east) / Math.SQRT2;
  return Math.min(Math.max(0.5 + distance / fade, 0), 1);
}
/** From pixels of the block to those of a face that is turned by 45 degrees, both from the middle. */
function toTurned(isToEast, east, south) {
  const scale = Math.SQRT1_2 / LANE_WIDTH;
  const turn = isToEast ? -1 : 1;
  return [(east - turn * south) * scale, (turn * east + south) * scale];
}
const paintFill = (isToEast, hidden) => (x, y) => {
  const [east, south] = [x, y].map((position) => ((position + 0.5) / CUT_SIZE) * 16 - 8);
  const foldPart = hidden ? getFoldPart(hidden, east, south, FOLD_FADE) : 1;
  const [across, along] = toTurned(isToEast, east, south);
  return [...getStillLane(Math.round(across)), getFadedAlpha((1 - getRimPart(across, along)) * foldPart)];
};

/**
 * The turned pixels drawn into an upright picture, so that one face with the corners of the
 * block shows all of the water. There is no second picture that has to end where this one
 * starts: the game rounds places in pictures as well, and showed a line along such a border.
 * At a fold both halves have the same picture, so they may fade into each other.
 * `getColor` gets positions on the turned face, in its pixels from the middle. Returns what paints
 * the whole picture, or one half of a fold.
 */
export function paintDrawn(isToEast, size, getColor) {
  const toBlock = (position) => (position / size) * 16 - 8;
  const getMean = (x, y, frame) => {
    const samples = SAMPLE_PLACES.flatMap((dx) => SAMPLE_PLACES.map((dy) => {
      const [across, along] = toTurned(isToEast, toBlock(x + dx), toBlock(y + dy));
      return getColor(across, along, frame);
    }));
    return [0, 1, 2, 3].map((channel) => samples.reduce((sum, sample) => sum + sample[channel], 0) / samples.length);
  };
  // The whole picture and the halves of all folds need the same ones
  const means = new Map();
  return (hidden) => (x, y, frame) => {
    const key = (frame * size + y) * size + x;
    if (!means.has(key)) means.set(key, getMean(x, y, frame));
    const [red, green, blue, alpha] = means.get(key);
    // Wide enough for a few steps in the coarse picture
    const part = hidden ? getFoldPart(hidden, toBlock(x + 0.5), toBlock(y + 0.5), (DRAWN_FOLD_PIXELS * 16) / size) : 1;
    return [...[red, green, blue].map(Math.round), fadeAlpha(alpha, part)];
  };
}
const getLaneColor = (across, along, frame) => addAlpha(LANE_COLORS[getLanePart(Math.round(across), Math.floor(along) + 0.5, frame)]);
/** Edges between two colours are smoothed by looking at this many places in each direction. */
const SAMPLE_PLACES = Array.from({ length: 6 }, (_, index) => (index + 0.5) / 6);
const DRAWN_FOLD_PIXELS = 4;
const DRAWN_SIZES = [32, 64];

// Flecks look the same from all sides, so their picture can move any way without being turned
const FLECKS = [[1, 2], [9, 0], [5, 7], [13, 6], [2, 12], [10, 11]];
const DOTS = [[6, 3], [14, 13], [7, 14], [0, 8], [10, 5]];
const DIM_FLECKS = [[4, 0], [12, 3], [9, 8], [5, 10], [14, 9], [1, 5]];
const isInFleck = (flecks, x, y, size) => flecks.some(([left, top]) => wrap(x - left, 16) < size && wrap(y - top, 16) < size);
/** `east` is how far they move to the east while they move north by one pixel. */
const paintFlecks = (east) => (x, y, frame) => {
  const [pictureX, pictureY] = [x - east * frame, y + frame];
  if (isInFleck(FLECKS, pictureX, pictureY, 2) || isInFleck(DOTS, pictureX, pictureY, 1)) return FREE_PATTERN;
  return isInFleck(DIM_FLECKS, pictureX, pictureY, 2) ? FREE_LINE : FREE_WATER;
};

/** The whole picture, and one for either half of every fold. */
export const withFolds = (name, makePaint, rest) => [
  { name, paint: makePaint(), ...rest },
  ...Object.entries(KEEPS).map(([hidden, keeps]) => ({ name: `${name}_${hidden.toLowerCase()}`, paint: makePaint(keeps, hidden), ...rest })),
];

/** Name, picture, frames and size of every texture. */
export function getClearTextures(paintFlow, paintStill) {
  const turned = { frames: DIAGONAL_PIXELS / 2, size: DIAGONAL_PICTURE_SIZE };
  const sides = (prefix, paintSide, color, alpha) => Object.entries(BRIGHTNESS).flatMap(([shade, brightness]) => [
    { name: `${prefix}side_${shade}`, paint: paintSide(brightness), frames: 16 },
    ...Object.entries(WEDGES).map(([end, keeps]) => ({ name: `${prefix}wedge_${end}_${shade}`, paint: cut(dim(color, brightness), alpha, keeps), frames: 1, size: CUT_SIZE })),
  ]);
  return [
    { name: "still", paint: makeClear(paintStill), frames: 1 },
    ...withFolds("plain", (keeps = () => true) => cut(WATER, WATER_ALPHA, keeps), { frames: 1, size: CUT_SIZE }),
    ...withFolds("stream", (keeps) => paintStream(paintFlow, keeps), { frames: 16 }),
    { name: "pattern", paint: paintPattern, ...turned },
    ...sides("", (brightness) => makeClear(paintFlow, brightness), WATER, WATER_ALPHA),

    ...withFolds("one_still", (_, hidden) => paintOne(paintStill, hidden), { frames: 1 }),
    ...withFolds("one_flow", (_, hidden) => paintOne(paintFlow, hidden), { frames: 16 }),
    ...sides("one_", (brightness) => (...position) => addAlpha(paintFlow(...position), brightness), FREE_WATER, FREE_WATER_ALPHA),
    ...Object.entries({ flecks: 0, flecks_to_east: 1, flecks_to_west: -1 }).flatMap(([name, east]) =>
      withFolds(name, (_, hidden) => paintOne(paintFlecks(east), hidden), { frames: 16 })),
    { name: "turned", paint: toLane(paintLanes(isMiddleInBlock)), ...turned },
    { name: "core", paint: toMiddleOfPicture(paintLanes(isWhollyInBlock)), ...turned },
    { name: "rim", paint: paintRim, frames: 1, size: DIAGONAL_PICTURE_SIZE * RIM_DETAIL },
    { name: "strips", paint: toMiddleOfPicture(paintLanes(() => true)), ...turned },
    ...["east", "west"].flatMap((side) => withFolds(`fill_to_${side}`, (_, hidden) => paintFill(side === "east", hidden), { frames: 1, size: CUT_SIZE })),
    ...DRAWN_SIZES.flatMap((size) => ["east", "west"].flatMap((side) => {
      const paint = paintDrawn(side === "east", size, getLaneColor);
      return withFolds(`drawn${size}_to_${side}`, (_, hidden) => paint(hidden), { frames: DIAGONAL_PIXELS / 2, size });
    })),
  ];
}

/**
 * Lays a turned face on a plane of the top. Of its two directions the one along the fold is
 * exactly above its place on the ground, so both planes have the same corners there.
 */
function turnToFlow({ middle, east, south, hidden = "" }, isToEast, lift = 0) {
  const y = flatten(middle + lift);
  const direct = Math.SQRT1_2;
  const [across, along] = isToEast ? [[direct, direct], [-direct, direct]] : [[direct, -direct], [direct, direct]];
  const toSlope = ([x, z]) => (east * x + south * z) / 16 / STRETCH;
  const onPlane = ([x, z]) => normalize([x, toSlope([x, z]), z]);
  const up = normalize([-toSlope([1, 0]), 1, -toSlope([0, 1])]);
  const isFoldAcross = getPatternPart(hidden, isToEast).slice(2).includes(0);
  const acrossAxis = isFoldAcross ? onPlane(across) : cross(up, onPlane(along));
  const alongAxis = isFoldAcross ? cross(onPlane(across), up) : onPlane(along);
  return {
    y,
    scale: [across, along].map((direction) => Math.hypot(1, toSlope(direction))),
    turn: { pivot: [8, y, 8], ...toAngles(acrossAxis, up, alongAxis) },
  };
}

/** A face with turned pixels. A fold runs through its middle, so it needs no cut there. */
function turnedFace(plane, isToEast, material, lift) {
  const { y, scale: [scaleX, scaleZ], turn } = turnToFlow(plane, isToEast, lift);
  const [firstX, lastX, firstZ, lastZ] = getPatternPart(plane.hidden, isToEast);
  const place = (position, count, scale) => 8 + (position * count * LANE_WIDTH * scale) / 2;
  const toPicture = (position, count) => (((position + 1) / 2) * count * 16) / DIAGONAL_PICTURE_SIZE;
  return cube(
    [place(firstX, LANES, scaleX), y, place(firstZ, ROWS, scaleZ)], [place(lastX, LANES, scaleX), y, place(lastZ, ROWS, scaleZ)], "up",
    topUv(toPicture(firstX, LANES), toPicture(firstZ, ROWS), toPicture(lastX, LANES), toPicture(lastZ, ROWS), material),
    turn,
  );
}

/** A part of the turned face, given in pixels from its middle, with a picture that has no edge. */
function turnedPart(plane, isToEast, [left, right], [back, front], material = "strips") {
  const { y, scale: [scaleX, scaleZ], turn } = turnToFlow(plane, isToEast);
  const place = (position, scale) => 8 + position * LANE_WIDTH * scale;
  const toPicture = (position) => ((position + STRIP_PICTURE_MIDDLE) * 16) / DIAGONAL_PICTURE_SIZE;
  // The middle of a lane is a whole number, so across them the picture is half a pixel further
  const uv = topUv(toPicture(left + 0.5), toPicture(back), toPicture(right + 0.5), toPicture(front), material);
  return cube([place(left, scaleX), y, place(back, scaleZ)], [place(right, scaleX), y, place(front, scaleZ)], "up", uv, turn);
}
const getPartInPixels = (plane, isToEast) => getPatternPart(plane.hidden, isToEast).map((position) => (position * DIAGONAL_PIXELS) / 2);

/** The same face as strips that each end at the edge of the block. */
function turnedStrips(plane, isToEast) {
  const [firstX, lastX, firstZ, lastZ] = getPartInPixels(plane, isToEast);
  return Array.from({ length: (lastX - firstX) / STRIP_WIDTH }, (_, index) => {
    const [left, right] = [index, index + 1].map((count) => firstX + count * STRIP_WIDTH);
    const reach = DIAGONAL_PIXELS / 2 - Math.abs(left + right) / 2;
    return turnedPart(plane, isToEast, [left, right], [Math.max(firstZ, -reach), Math.min(lastZ, reach)]);
  });
}

/**
 * The pixels in two of the corners. A face with them would make the model longer than the 30
 * pixels that the game allows, and without them there are holes where four blocks meet.
 */
function cornerPixels(plane, isToEast) {
  const [firstX, lastX, firstZ, lastZ] = getPartInPixels(plane, isToEast);
  const lane = [Math.max(firstX, -0.5), Math.min(lastX, 0.5)];
  const [inner, outer] = [ROWS / 2, ROWS / 2 + 1];
  return [[-outer, -inner], [inner, outer]].filter(([back, front]) => back >= firstZ && front <= lastZ).map((row) => turnedPart(plane, isToEast, lane, row));
}

/** The whole pixels and the still picture around them, up to where that has faded away. */
function coreFaces(plane, isToEast) {
  const [firstX, lastX, firstZ, lastZ] = getPatternPart(plane.hidden, isToEast);
  const { across, along } = RIM_END;
  return ["core", "rim"].map((material) => turnedPart(plane, isToEast, [firstX * across, lastX * across], [firstZ * along, lastZ * along], material));
}

/** An upright face for every plane of the top. */
const cover = (planes, name, lift = 0) => planes.map((plane) => {
  const material = plane.hidden ? `${name}_${plane.hidden.toLowerCase()}` : name;
  return planePart({ ...plane, middle: plane.middle + lift }, [0, 0, 16, 16], topUv(0, 0, 16, 16, material));
});

/** The ways to make the top. `one` means that water and pattern are one picture. */
const TOPS = {
  /** The pattern lies on the water. */
  layers: {
    materials: /^(still|plain|stream|pattern)/,
    straight: (planes) => [...cover(planes, "plain"), ...cover(planes, "stream", PATTERN_LIFT)],
    diagonal: (planes, isToEast) => [...cover(planes, "plain"), ...planes.map((plane) => turnedFace(plane, isToEast, "pattern", PATTERN_LIFT))],
  },
  /** Nothing is turned: the picture moves diagonally. */
  upright: {
    isOne: true,
    materials: /^(one_still|flecks)/,
    straight: (planes) => cover(planes, "flecks"),
    diagonal: (planes, isToEast) => cover(planes, `flecks_to_${isToEast ? "east" : "west"}`),
  },
  /** The pixels at the edge belong to the block that their middle is in. */
  turned: {
    isOne: true,
    materials: /^(one_still|one_flow|turned|strips)/,
    straight: (planes) => cover(planes, "one_flow"),
    diagonal: (planes, isToEast) => planes.flatMap((plane) => [turnedFace(plane, isToEast, "turned"), ...cornerPixels(plane, isToEast)]),
  },
  strips: {
    isOne: true,
    materials: /^(one_still|one_flow|strips)/,
    straight: (planes) => cover(planes, "one_flow"),
    diagonal: (planes, isToEast) => planes.flatMap((plane) => turnedStrips(plane, isToEast)),
  },
  /** A still picture fills what the whole pixels leave open at the edge. */
  filled: {
    isOne: true,
    materials: /^(one_still|one_flow|core|rim|fill)/,
    straight: (planes) => cover(planes, "one_flow"),
    diagonal: (planes, isToEast) => [...cover(planes, `fill_to_${isToEast ? "east" : "west"}`), ...planes.flatMap((plane) => coreFaces(plane, isToEast))],
  },
  /** One upright face with the turned pixels drawn into its picture. */
  ...Object.fromEntries(DRAWN_SIZES.map((size) => [`drawn${size}`, {
    isOne: true,
    materials: new RegExp(`^(one_still|one_flow|drawn${size}_)`),
    straight: (planes) => cover(planes, "one_flow"),
    diagonal: (planes, isToEast) => cover(planes, `drawn${size}_to_${isToEast ? "east" : "west"}`),
  }])),
};

/** `corners` are whole steps and decide the picture, `heights` are those of the model. */
export function topFaces(way, corners, heights = corners.map(toSteadyPixels)) {
  const { isOne, straight, diagonal } = TOPS[way];
  const { planes } = findPlanes(heights);
  const direction = findFlowDirection(corners);
  if (direction === "none") return cover(planes, isOne ? "one_still" : "still");
  return direction === "straight" ? straight(planes) : diagonal(planes, direction === "east");
}

/**
 * Sheared bands that follow the edge of the surface on one side. The height `base` is in the
 * middle of the model.
 */
function makeBands(face, low, high, base) {
  const isNorthOrSouth = face === "north" || face === "south";
  const at = face === "south" || face === "east" ? 16 : 0;
  const angle = Math.atan((high - low) / 16 / STRETCH);
  const middle = 8 + ((low + high) / 2 - base) / STRETCH;
  const reach = 8 / Math.cos(angle);
  const turn = isNorthOrSouth
    ? { pivot: [8, middle, at], x: 0, z: toDegrees(angle) }
    : { pivot: [at, middle, 8], x: -toDegrees(angle), z: 0 };
  // The ends lean, so the deeper a part lies, the further it is past the higher end, and the
  // wider is the gap at the lower one: up to 0.2 pixels, which showed as a line at the corner.
  const getLean = (depth) => (depth / STRETCH) * Math.sin(angle);
  /**
   * The part between two depths below the edge of the surface. If it is not at the surface, whose
   * corners it would have to meet, it can be moved back along the slope to where it is right in
   * its middle.
   */
  return (from, to, uv, isMovedBack = false) => {
    const [y0, y1] = [to, from].map((depth) => middle - (depth / STRETCH) * Math.cos(angle));
    const start = 8 - reach - (isMovedBack ? getLean((from + to) / 2) : 0);
    return isNorthOrSouth
      ? cube([start, y0, at], [start + 2 * reach, y1, at], face, uv, turn)
      : cube([at, y0, start], [at, y1, start + 2 * reach], face, uv, turn);
  };
}

/** The pattern leans with the surface, and the part that is cut has none, so that it fits any height. */
const getPlainSlant = (end) => ({ band: "side", longestBand: 16, wedge: { uv: [0, 0], uv_size: [16, 16], name: `wedge_${end}` } });

/**
 * A sheared side goes on below its cell, which the floor hides. Above more water that would
 * show. So there a sheared band follows the edge of the surface, as high as the lower end,
 * and the rest is cut by its picture where the cell below starts. `getSlant` chooses
 * the pictures of both from the higher end and how much higher it is. There may be one more for
 * `floor`, an upright row that fills what the cut leaves open.
 */
export function sideAboveWater(face, low, high, base = 8, getSlant = getPlainSlant) {
  // Seen from outside, the picture runs against the coordinate on two of the sides
  const isMirrored = face === "north" || face === "east";
  const direction = face === "north" || face === "south" ? "north_south" : "west_east";
  const [bottom, top] = [Math.min(low, high), Math.max(low, high)];
  const band = makeBands(face, low, high, base);

  // Upside down, so that the picture moves down
  const makeBand = (name, length) => band(0, bottom, { uv: [0, length], uv_size: [16, -length], material_instance: `${name}_${direction}` });
  if (top === bottom) return [makeBand("side", bottom)];
  const { band: name, longestBand, wedge, floor } = getSlant(high > low === isMirrored ? "left" : "right", top - bottom);
  return [
    makeBand(name, Math.min(bottom, longestBand)),
    band(bottom, top, { uv: wedge.uv, uv_size: wedge.uv_size, material_instance: `${wedge.name}_${direction}` }, true),
    ...(floor ? [makeUpright(face, [0, 16], FLOOR_ROW, base, { uv: floor.uv, uv_size: floor.uv_size, material_instance: `${floor.name}_${direction}` })] : []),
  ];
}

/** In pixels. The row is one pixel of the picture. */
export const FLOOR_ROW = 1;
const FLOOR_ROW_PARTS = 16;

/** Part of a side that stands on the floor of the cell. */
function makeUpright(face, [from, to], top, base, uv) {
  const at = face === "south" || face === "east" ? 16 : 0;
  const [y0, y1] = [0, top].map((height) => 8 + (height - base) / STRETCH);
  return face === "north" || face === "south"
    ? cube([from, y0, at], [to, y1, at], face, uv)
    : cube([at, y0, from], [at, y1, to], face, uv);
}

/**
 * An upright row along the floor of the cell. The picture of a slanted side can only end there in
 * stairs. With this row behind it, it may end above the floor, and the edge is straight.
 * Where the surface comes down below the row, the row follows it in narrow parts.
 */
export function floorRow(face, low, high, base) {
  const direction = face === "north" || face === "south" ? "north_south" : "west_east";
  const isMirrored = face === "north" || face === "east";
  const parts = Math.min(low, high) < FLOOR_ROW ? FLOOR_ROW_PARTS : 1;
  return Array.from({ length: parts }, (_, part) => {
    const [from, to] = [part, part + 1].map((count) => (count * 16) / parts);
    const top = Math.min(FLOOR_ROW, ...[from, to].map((position) => low + ((high - low) * position) / 16));
    return makeUpright(face, [from, to], top, base, { uv: [isMirrored ? 16 - to : from, top], uv_size: [to - from, -top], material_instance: `side_${direction}` });
  });
}

function buildClearBones({ corners, isAboveWater }, way) {
  const buildSide = isAboveWater ? sideAboveWater : sideFaces;
  const [nw, ne, se, sw] = corners.map(toSteadyPixels);
  const isCovered = corners.every((corner) => corner === COVERED);
  return [
    ...(isCovered ? [] : [{ name: "top", cubes: topFaces(way, corners) }]),
    { name: "north", cubes: buildSide("north", nw, ne) },
    { name: "south", cubes: buildSide("south", sw, se) },
    { name: "west", cubes: buildSide("west", nw, sw) },
    { name: "east", cubes: buildSide("east", ne, se) },
  ];
}

/** The shapes of the scene, each in the turn that `toCanonical` picks. */
export function findClearShapes(toCanonical) {
  const all = CELLS.map(([x, y, z]) => ({
    corners: toCanonical(getCornerSteps((dx, dz) => getSteps(x + dx, y, z + dz))),
    isAboveWater: isAboveWater(x, y, z),
  }));
  return [...new Map(all.map((shape) => [toShapeKey(shape), shape])).values()];
}

export const toShapeKey = ({ corners, isAboveWater }) => `${corners.join()}${isAboveWater ? " above water" : ""}`;

const toGeometryName = (way, index) => `geometry.shear_clear_${way}_${index}`;

export const makeClearGeometry = (way, shapes) =>
  shapes.map((shape, index) => makeGeometry(toGeometryName(way, index), buildClearBones(shape, way)));

export const makeGeometry = (identifier, bones) => ({
  description: { identifier, texture_width: 16, texture_height: 16, visible_bounds_width: 2, visible_bounds_height: 2, visible_bounds_offset: [0, 0.5, 0] },
  bones,
});

const PLAIN_WEDGES = Object.keys(WEDGES).map((end) => `wedge_${end}`);

/** The materials of a block, for whether it is turned sideways. */
export function makeMaterials(way, textures, { prefix = "shear_clear_", renderMethod = "blend", slants = PLAIN_WEDGES } = {}) {
  const { isOne, materials: ownMaterials } = TOPS[way];
  const material = (texture, isDimmedByGame = true) => ({ texture: `${prefix}${texture}`, render_method: renderMethod, ambient_occlusion: 0, face_dimming: isDimmedByGame });
  /** Sides have their brightness in the picture, so it has to change places when the block is turned. */
  return (isTurnedSideways) => {
    const [northSouth, westEast] = isTurnedSideways ? ["dark", "light"] : ["light", "dark"];
    const sides = Object.entries({ north_south: northSouth, west_east: westEast }).flatMap(([direction, shade]) =>
      ["side", ...slants].map((name) => [`${name}_${direction}`, material(`${isOne ? "one_" : ""}${name}_${shade}`, false)]));
    const tops = textures.filter(({ name }) => ownMaterials.test(name)).map(({ name }) => [name, material(name)]);
    return { "*": material(isOne ? "one_still" : "still"), ...Object.fromEntries([...tops, ...sides]) };
  };
}

export const toShapeCondition = (index) => `q.block_state('shear:shape_high') == ${Math.floor(index / VALUES_PER_STATE)} && q.block_state('shear:shape_low') == ${index % VALUES_PER_STATE}`;

export function makeClearBlock({ way, block }, shapes, textures, { culling, stretch }) {
  const materials = makeMaterials(way, textures);
  const geometry = (index) => ({ identifier: toGeometryName(way, index), culling });
  return makeBlock(block, shapes.length, {
    "minecraft:geometry": geometry(0),
    "minecraft:material_instances": materials(false),
    "minecraft:transformation": { scale: [1, stretch, 1] },
  }, [
    ...shapes.map((_, index) => ({ condition: toShapeCondition(index), components: { "minecraft:geometry": geometry(index) } })),
    ...[1, 2, 3].map((turns) => ({
      condition: `q.block_state('shear:turn') == ${turns}`,
      components: {
        "minecraft:transformation": { rotation: toRotation(turns), scale: [1, stretch, 1] },
        ...(turns % 2 === 1 && { "minecraft:material_instances": materials(true) }),
      },
    })),
  ]);
}

export const toRotation = (turns) => [0, turns === 3 ? -90 : turns * 90, 0];

/** A block that shows one of the shapes in one of four turns. */
export function makeBlock(identifier, shapeCount, components, permutations) {
  const countTo = (length) => Array.from({ length }, (_, index) => index);
  return {
    format_version: "1.26.60",
    "minecraft:block": {
      description: {
        identifier,
        states: {
          // A state needs at least two values
          "shear:shape_high": countTo(Math.max(Math.ceil(shapeCount / VALUES_PER_STATE), 2)),
          "shear:shape_low": countTo(VALUES_PER_STATE),
          "shear:turn": countTo(4),
        },
      },
      components: {
        "minecraft:collision_box": false,
        "minecraft:selection_box": { origin: [-8, 7, -8], size: [16, 1, 16] },
        "minecraft:light_dampening": 0,
        "minecraft:destructible_by_mining": { seconds_to_destroy: 0 },
        "minecraft:loot": "loot_tables/empty.json",
        ...components,
      },
      permutations,
    },
  };
}
