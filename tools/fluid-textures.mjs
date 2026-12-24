// Turns the pictures of a fluid into all textures of its block. Its way of making the top is
// "drawn64" in clear-sample.mjs: what flows diagonally is drawn into an upright picture.
//
// Inside here, what flows moves towards the top of the picture. The files show it as on a
// waterfall, so they are turned upside down.
import { BRIGHTNESS, COARSE_FOLD_FADE, FLOOR_ROW, dim, fadeAlpha, getFoldPart, getLean, paintDrawn, withFolds, wrap } from "./clear-sample.mjs";
import { readPng } from "./png.mjs";
import { DIAGONAL_PIXELS } from "./shape.mjs";
import { SOURCE_STEPS, toSteadyPixels } from "../behavior_pack/scripts/heights.js";

const DRAWN_SIZE = 64;
/** What flows diagonally repeats after this many pixels, where an upright picture has 16. */
const DIAGONAL_PERIOD = DIAGONAL_PIXELS / 2;
const PICTURE_SIZE = 16;

/**
 * A slanted side is one sheared face as high as its higher end. Its picture is drawn the other way
 * round, so that the pattern stays upright and goes on in the cells next to it and below. That
 * takes one picture for every steepness. The lowest row is where the face ends below the floor.
 *
 * The finer a moving picture, the closer it has to be to move at all: with 64 pixels it stops
 * after 4 to 5 blocks.
 */
const SLANT_SIZE = 32;
const STEP_PIXELS = toSteadyPixels(1) - toSteadyPixels(0);
const RISES = Array.from({ length: SOURCE_STEPS }, (_, index) => index + 1);
const ENDS = ["right", "left"];
const toSlantName = (rise, end) => `slant${rise}_${end}`;
export const SLANT_NAMES = RISES.flatMap((rise) => ENDS.map((end) => toSlantName(rise, end)));

/** The picture of a slanted side, for its higher end and how high both ends are in pixels. */
export function getFlowingSlant(end, bottom, top) {
  const name = toSlantName(Math.round((top - bottom) / STEP_PIXELS), end);
  return { parts: [{ from: 0, to: top, uv: [0, top], uv_size: [PICTURE_SIZE, -top], name }] };
}

/**
 * What can be seen through has no room for a mistake at the floor: two faces on top of each other
 * are darker, and a gap is lighter. The leaning pixels of a slant cannot end in a straight line,
 * so they end above the floor. This picture has exactly what is then open, for every slant in a
 * row of its own. Only these few pixels are so fine that they stop moving after 2 blocks.
 */
const FLOOR_SIZE = 128;
const THINNEST = toSteadyPixels(0);
/** Where the fluid is thinnest at the lower end, its surface runs through the row and ends it. */
const FLOOR_NAMES = { floor: false, thin_floor: true };
export const CLEAR_SLANT_NAMES = [...SLANT_NAMES, ...Object.keys(FLOOR_NAMES)];

/** Like `getFlowingSlant`, for what can be seen through. */
export function getClearSlant(end, bottom, top) {
  const slant = getFlowingSlant(end, bottom, top);
  const row = SLANT_NAMES.indexOf(slant.parts[0].name) * FLOOR_ROW;
  const name = bottom < FLOOR_ROW ? "thin_floor" : "floor";
  return { ...slant, floor: { uv: [0, row + FLOOR_ROW], uv_size: [PICTURE_SIZE, -FLOOR_ROW], name } };
}

/** A picture has a size, a number of frames and `getColor(x, y, frame)`. It repeats on all sides. */
export function readPicture(path) {
  const { width, height, getPixel } = readPng(path);
  if (height % width !== 0) throw new Error(`${path}: the height has to be a multiple of the width, with square frames below each other`);
  return { size: width, frames: height / width, getColor: (x, y, frame = 0) => getPixel(wrap(x, width), wrap(y, width) + frame * width) };
}

const turnUpsideDown = ({ size, frames, getColor }) => ({ size, frames, getColor: (x, y, frame) => getColor(x, size - 1 - wrap(y, size), frame) });

/** A single frame is moved by one pixel at a time. */
const animate = (picture) => (picture.frames > 1
  ? picture
  : { size: picture.size, frames: picture.size, getColor: (x, y, frame) => picture.getColor(x, y + frame) });

/** As many as vanilla water has. */
const SHIMMER_FRAMES = 32;
/** How much stronger and weaker the pattern gets. */
const SHIMMER_STRENGTH = 0.6;

/**
 * Lets a single frame shimmer. As in vanilla, nothing moves where nothing flows: the pattern stays
 * in its place and gets stronger and weaker, not everywhere at the same time. At its strongest,
 * light places may turn white and dark ones black, which makes magma glow.
 */
function shimmer(picture) {
  if (picture.frames > 1) return picture;
  const { size, getColor } = picture;
  const mean = getMeanColor(picture);
  const wave = (turns) => Math.sin(2 * Math.PI * turns);
  return {
    size,
    frames: SHIMMER_FRAMES,
    getColor: (x, y, frame) => {
      // Whole waves across the picture, so that it goes on in the next block
      const delay = (wave(x / size) + wave(y / size)) / 4;
      const contrast = 1 + SHIMMER_STRENGTH * wave(frame / SHIMMER_FRAMES + delay);
      return getColor(x, y).map((value, channel) =>
        Math.round(Math.min(Math.max(mean[channel] + (value - mean[channel]) * contrast, 0), 255)));
    },
  };
}

/** Scales a picture. Each pixel gets the mean of what it covers, so that thin lines do not get lost. */
function resize({ size, frames, getColor }, newSize) {
  const step = size / newSize;
  const getShares = (position) => {
    const [start, end] = [position * step, (position + 1) * step];
    return Array.from({ length: Math.ceil(end) - Math.floor(start) }, (_, index) => {
      const at = Math.floor(start) + index;
      return { at, share: Math.min(at + 1, end) - Math.max(at, start) };
    });
  };
  return {
    size: newSize,
    frames,
    getColor: (x, y, frame) => {
      const sum = [0, 0, 0, 0];
      let total = 0;
      for (const row of getShares(wrap(y, newSize))) for (const column of getShares(wrap(x, newSize))) {
        const [red, green, blue, alpha] = getColor(column.at, row.at, frame);
        const share = row.share * column.share;
        total += share;
        // What cannot be seen has no part in the colour
        [red, green, blue].forEach((value, channel) => { sum[channel] += value * alpha * share; });
        sum[3] += alpha * share;
      }
      return [...sum.slice(0, 3).map((value) => Math.round(value / (sum[3] || 1))), Math.round(sum[3] / total)];
    },
  };
}

function listColors({ size, frames, getColor }) {
  return Array.from({ length: size * size * frames }, (_, index) => getColor(index % size, Math.floor(index / size) % size, Math.floor(index / size ** 2)));
}

const getMeanColor = (picture) => {
  const colors = listColors(picture);
  return [0, 1, 2, 3].map((channel) => colors.reduce((sum, color) => sum + color[channel], 0) / colors.length);
};
const getMedian = (values) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)];
const getMedianColor = (picture) => {
  const colors = listColors(picture);
  return [0, 1, 2, 3].map((channel) => getMedian(colors.map((color) => color[channel])));
};
const getLight = ([red, green, blue]) => 0.3 * red + 0.59 * green + 0.11 * blue;
const getLightestColor = (picture) => listColors(picture).reduce((a, b) => (getLight(b) > getLight(a) ? b : a));

/** One of the halves of a fold fades out where the other one fades in. */
const paintPicture = ({ size, getColor }, hidden) => (x, y, frame) => {
  const [red, green, blue, alpha] = getColor(x, y, frame);
  const toBlock = (position) => ((position + 0.5) / size) * PICTURE_SIZE - PICTURE_SIZE / 2;
  const part = hidden ? getFoldPart(hidden, toBlock(x), toBlock(y), COARSE_FOLD_FADE) : 1;
  return [red, green, blue, fadeAlpha(alpha, part)];
};

const dimColor = ([red, green, blue, alpha], brightness) => [...dim([red, green, blue], brightness), alpha];

/** How much higher the surface is than at the lower end, in pixels of the block. */
const getRise = (rise, end, across) => (rise * STEP_PIXELS * (end === "right" ? across : PICTURE_SIZE - across)) / PICTURE_SIZE;
const fromSlant = (position) => (position / SLANT_SIZE) * PICTURE_SIZE;

/**
 * How far a place of the picture is moved towards the higher end. A picture is for any height, so
 * this takes the middle one. That is wrong by 0.03 pixels at most.
 */
function getPictureLean(rise, up) {
  const height = rise * STEP_PIXELS;
  return getLean((PICTURE_SIZE + height) / 2 - up, height);
}

/** How high a place of the picture lies above the floor of the cell. */
function getHeight(rise, end, across, up) {
  const height = rise * STEP_PIXELS;
  return up - height + getRise(rise, end, across) + (getPictureLean(rise, up) * height) / PICTURE_SIZE;
}
const getLowestCorner = (rise, end, x, y) => Math.min(...[x, x + 1].map((position) => getHeight(rise, end, fromSlant(position), fromSlant(y))));

/**
 * Pixels that reach below the floor are left out. For what can be seen through, `paintFloor`
 * fills the rest. Something opaque has a whole row of pixels behind it instead, see `floorRow`.
 * Whatever lies on that row has its colour, or the two would flicker.
 */
const paintSlant = ({ size, getColor }, rise, end, brightness, isWhole) => {
  const toPicture = (position) => Math.floor((position * size) / PICTURE_SIZE);
  return (x, y, frame) => {
    const lowest = getLowestCorner(rise, end, x, y);
    const middle = getHeight(rise, end, fromSlant(x + 0.5), fromSlant(y + 0.5));
    const isOnFloorRow = isWhole && lowest < FLOOR_ROW;
    const [red, green, blue, alpha] = getColor(toPicture(fromSlant(x + 0.5)), isOnFloorRow ? 0 : toPicture(middle), frame);
    return [...dim([red, green, blue], brightness), lowest < 0 ? 0 : alpha];
  };
};

/** Where in a pixel to look, to find out how much of it is open. */
const PLACES = [0.125, 0.375, 0.625, 0.875];

/** The rows of `getClearSlant`: what is below the surface, but not covered by the slant. */
function paintFloor({ size, getColor }, brightness, isThin) {
  const toBlock = (position) => (position / FLOOR_SIZE) * PICTURE_SIZE;
  const isOpen = (rise, end, across, height) => {
    const surface = getRise(rise, end, across) + THINNEST;
    if (isThin && height > surface) return false;
    // The place of the picture that is seen there
    const up = height + rise * STEP_PIXELS - getRise(rise, end, across);
    const x = Math.floor(((across + getPictureLean(rise, up) * (end === "right" ? -1 : 1)) * SLANT_SIZE) / PICTURE_SIZE);
    return x < 0 || x >= SLANT_SIZE || getLowestCorner(rise, end, x, Math.floor((up * SLANT_SIZE) / PICTURE_SIZE)) < 0;
  };
  const slants = RISES.flatMap((rise) => ENDS.map((end) => [rise, end]));
  return (x, y, frame) => {
    const slant = Math.floor(toBlock(y) / FLOOR_ROW);
    const open = PLACES.flatMap((dx) => PLACES.map((dy) => isOpen(...slants[slant], toBlock(x + dx), toBlock(y + dy) - slant * FLOOR_ROW))).filter(Boolean);
    const [red, green, blue, alpha] = getColor(Math.floor((x * size) / FLOOR_SIZE), 0, frame);
    return [...dim([red, green, blue], brightness), fadeAlpha(alpha, open.length / PLACES.length ** 2)];
  };
}

/** `still`, `flow` and maybe `diagonal` are pictures. Returns name, picture, frames and size of every texture. */
export function makeFluidTextures({ still, flow, diagonal }) {
  const resting = shimmer(still);
  const flowing = turnUpsideDown(flow);
  const turned = animate(diagonal ? turnUpsideDown(diagonal) : resize(flowing, Math.round((flow.size * DIAGONAL_PERIOD) / PICTURE_SIZE)));
  const straight = animate(flowing);
  const isWhole = isOpaque([still, flow]);
  const detail = turned.size / DIAGONAL_PERIOD;
  // Across, the middle of a pixel is a whole number, but along it is a half
  const getTurnedColor = (across, along, frame) => turned.getColor(Math.floor((across + 0.5) * detail), Math.floor(along * detail), frame);

  return [
    ...withFolds("one_still", (_, hidden) => paintPicture(resting, hidden), resting).map((texture) => ({ ...texture, isStill: true })),
    ...withFolds("one_flow", (_, hidden) => paintPicture(straight, hidden), straight),
    ...Object.entries(BRIGHTNESS).flatMap(([shade, brightness]) => [
      { name: `one_side_${shade}`, paint: (...position) => dimColor(straight.getColor(...position), brightness), frames: straight.frames, size: straight.size },
      ...RISES.flatMap((rise) => ENDS.map((end) => ({
        name: `one_${toSlantName(rise, end)}_${shade}`,
        paint: paintSlant(straight, rise, end, brightness, isWhole),
        frames: straight.frames,
        size: SLANT_SIZE,
      }))),
      ...(isWhole ? [] : Object.entries(FLOOR_NAMES).map(([name, isThin]) => (
        { name: `one_${name}_${shade}`, paint: paintFloor(straight, brightness, isThin), frames: straight.frames, size: FLOOR_SIZE }))),
    ]),
    ...["east", "west"].flatMap((side) => {
      const paint = paintDrawn(side === "east", DRAWN_SIZE, getTurnedColor);
      return withFolds(`drawn${DRAWN_SIZE}_to_${side}`, (_, hidden) => paint(hidden), { frames: turned.frames, size: DRAWN_SIZE });
    }),
  ];
}
export const isOpaque = (pictures) => pictures.every((picture) => listColors(picture).every(([, , , alpha]) => alpha === 255));

const mix = (from, to, part) => from.map((value, channel) => Math.round(value + (to[channel] - value) * part));

/** Colours of a picture from dark to light, each as often as it is in there. */
export function getTypicalColors(picture, count) {
  const colors = listColors(picture).sort((a, b) => getLight(a) - getLight(b));
  return Array.from({ length: count }, (_, index) => colors[Math.floor(((index + 0.5) / count) * colors.length)].slice(0, 3));
}

/** The lightest colours of a picture, each once. */
export function getLightColors(picture, count) {
  const colors = new Map(listColors(picture).map((color) => [color.slice(0, 3).join(), color.slice(0, 3)]));
  return [...colors.values()].sort((a, b) => getLight(b) - getLight(a)).slice(0, count);
}

/** Five colours for the fluid in a bucket, from dark to light. */
export function getBucketColors({ still, flow }) {
  const [base, light] = [getMedianColor(still), getLightestColor(flow)].map((color) => color.slice(0, 3));
  return [dim(base, 0.85), base, mix(base, light, 0.15), mix(base, light, 0.5), light].map((color) => [...color, 255]);
}
