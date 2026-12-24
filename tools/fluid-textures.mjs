// Turns the pictures of a fluid into all textures of its block. Its way of making the top is
// "drawn64" in clear-sample.mjs: what flows diagonally is drawn into an upright picture.
//
// Inside here, what flows moves towards the top of the picture. The files show it as on a
// waterfall, so they are turned upside down.
import { BRIGHTNESS, COARSE_FOLD_FADE, FLOOR_ROW, dim, fadeAlpha, getFoldPart, paintDrawn, withFolds, wrap } from "./clear-sample.mjs";
import { readPng } from "./png.mjs";
import { DIAGONAL_PIXELS } from "./shape.mjs";
import { SOURCE_STEPS, toSteadyPixels } from "../behavior_pack/scripts/heights.js";

const DRAWN_SIZE = 64;
/** What flows diagonally repeats after this many pixels, where an upright picture has 16. */
const DIAGONAL_PERIOD = DIAGONAL_PIXELS / 2;
const PICTURE_SIZE = 16;

/**
 * A slanted side is a band along the edge of the surface with a triangle below it, both sheared.
 * Their picture is drawn the other way round, so that the pattern stays upright and goes on in
 * the cells next to it and below. That takes one picture for every steepness. The band ends where
 * the picture starts, and from there the triangle goes on at its other end. Together they are
 * never higher than the picture. Where they would share a row of pixels, the triangle gets it,
 * and the band is squeezed by a quarter of a pixel.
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

/** The pictures of a slanted side, for its higher end and how many pixels higher that is. */
export function getFlowingSlant(end, height) {
  const name = toSlantName(Math.round(height / STEP_PIXELS), end);
  const wedgeRows = Math.ceil((height * SLANT_SIZE) / PICTURE_SIZE);
  const longestBand = PICTURE_SIZE - (wedgeRows * PICTURE_SIZE) / SLANT_SIZE;
  return { band: name, longestBand, wedge: { uv: [0, PICTURE_SIZE], uv_size: [PICTURE_SIZE, -height], name } };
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

/** How much of a pixel lies above the line where the cell below starts. */
const PLACES = [0.125, 0.375, 0.625, 0.875];
function getPartInCell(x, y, getRise) {
  const toBlock = (position) => (position / SLANT_SIZE) * PICTURE_SIZE;
  const isInside = (dx, dy) => PICTURE_SIZE - toBlock(y + dy) <= getRise(toBlock(x + dx));
  return PLACES.flatMap((dx) => PLACES.map((dy) => isInside(dx, dy))).filter(Boolean).length / PLACES.length ** 2;
}

/**
 * An opaque pixel cannot be there in part, so those that reach below the floor are left out. The
 * model has a row of pixels behind them, see `floorRow`. Whatever lies on that row has its
 * colour, or the two would flicker.
 */
const paintSlant = ({ size, getColor }, rise, end, brightness, isWhole) => {
  const height = rise * STEP_PIXELS;
  /** How much higher the surface is than at the lower end, in pixels of the block. */
  const getRise = (across) => (height * (end === "right" ? across : PICTURE_SIZE - across)) / PICTURE_SIZE;
  const toBlock = (position) => (position / SLANT_SIZE) * PICTURE_SIZE;
  const toPicture = (position) => Math.floor((position * size) / PICTURE_SIZE);
  return (x, y, frame) => {
    const isInWedge = PICTURE_SIZE - toBlock(y + 1) < height;
    /** Above the floor of the cell. */
    const toHeight = (dx, dy) => toBlock(y + dy) + getRise(toBlock(x + dx)) - (isInWedge ? PICTURE_SIZE : 0);
    const lowest = Math.min(toHeight(0, 0), toHeight(1, 0));
    const isOnFloorRow = isWhole && lowest >= 0 && lowest < FLOOR_ROW;
    const row = isOnFloorRow ? 0 : toPicture(toHeight(0.5, 0.5));
    const [red, green, blue, alpha] = getColor(toPicture(toBlock(x + 0.5)), row, frame);
    const part = isWhole ? Number(lowest >= 0) : getPartInCell(x, y, getRise);
    return [...dim([red, green, blue], brightness), fadeAlpha(alpha, isInWedge ? part : 1)];
  };
};

/** `still`, `flow` and maybe `diagonal` are pictures. Returns name, picture, frames and size of every texture. */
export function makeFluidTextures({ still, flow, diagonal }) {
  const flowing = turnUpsideDown(flow);
  const turned = animate(diagonal ? turnUpsideDown(diagonal) : resize(flowing, Math.round((flow.size * DIAGONAL_PERIOD) / PICTURE_SIZE)));
  const straight = animate(flowing);
  const isWhole = isOpaque([still, flow]);
  const detail = turned.size / DIAGONAL_PERIOD;
  // Across, the middle of a pixel is a whole number, but along it is a half
  const getTurnedColor = (across, along, frame) => turned.getColor(Math.floor((across + 0.5) * detail), Math.floor(along * detail), frame);

  return [
    ...withFolds("one_still", (_, hidden) => paintPicture(still, hidden), still),
    ...withFolds("one_flow", (_, hidden) => paintPicture(straight, hidden), straight),
    ...Object.entries(BRIGHTNESS).flatMap(([shade, brightness]) => [
      { name: `one_side_${shade}`, paint: (...position) => dimColor(straight.getColor(...position), brightness), frames: straight.frames, size: straight.size },
      ...RISES.flatMap((rise) => ENDS.map((end) => ({
        name: `one_${toSlantName(rise, end)}_${shade}`,
        paint: paintSlant(straight, rise, end, brightness, isWhole),
        frames: straight.frames,
        size: SLANT_SIZE,
      }))),
    ]),
    ...["east", "west"].flatMap((side) => {
      const paint = paintDrawn(side === "east", DRAWN_SIZE, getTurnedColor);
      return withFolds(`drawn${DRAWN_SIZE}_to_${side}`, (_, hidden) => paint(hidden), { frames: turned.frames, size: DRAWN_SIZE });
    }),
  ];
}
export const isOpaque = (pictures) => pictures.every((picture) => listColors(picture).every(([, , , alpha]) => alpha === 255));

const mix = (from, to, part) => from.map((value, channel) => Math.round(value + (to[channel] - value) * part));

/** Five colours for the fluid in a bucket, from dark to light. */
export function getBucketColors({ still, flow }) {
  const [base, light] = [getMedianColor(still), getLightestColor(flow)].map((color) => color.slice(0, 3));
  return [dim(base, 0.85), base, mix(base, light, 0.15), mix(base, light, 0.5), light].map((color) => [...color, 255]);
}
