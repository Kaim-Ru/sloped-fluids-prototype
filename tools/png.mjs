// Reads and writes PNG files. Reading covers what drawing programs write: 8 bits per colour, or
// a palette of any size, not interlaced.
import { readFileSync } from "node:fs";
import { crc32, deflateSync, inflateSync } from "node:zlib";

const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
const PALETTE = 3;

/** The filter that each row of a PNG names in its first byte. */
function predict(filter, left, up, upLeft) {
  if (filter === 0) return 0;
  if (filter === 1) return left;
  if (filter === 2) return up;
  if (filter === 3) return (left + up) >> 1;
  const estimate = left + up - upLeft;
  const [toLeft, toUp, toUpLeft] = [left, up, upLeft].map((value) => Math.abs(estimate - value));
  if (toLeft <= toUp && toLeft <= toUpLeft) return left;
  return toUp <= toUpLeft ? up : upLeft;
}

function readChunks(file) {
  const chunks = [];
  for (let at = SIGNATURE.length; at < file.length; ) {
    const length = file.readUInt32BE(at);
    chunks.push({ type: file.toString("latin1", at + 4, at + 8), data: file.subarray(at + 8, at + 8 + length) });
    at += length + 12;
  }
  return chunks;
}

function unfilter(data, height, rowBytes, pixelBytes) {
  const rows = [];
  for (let y = 0; y < height; y++) {
    const filter = data[y * (rowBytes + 1)];
    const row = Buffer.from(data.subarray(y * (rowBytes + 1) + 1, (y + 1) * (rowBytes + 1)));
    for (let index = 0; index < rowBytes; index++) {
      row[index] += predict(filter, row[index - pixelBytes] ?? 0, rows[y - 1]?.[index] ?? 0, rows[y - 1]?.[index - pixelBytes] ?? 0);
    }
    rows.push(row);
  }
  return rows;
}

/** Returns the size and `getPixel(x, y)`, which gives red, green, blue and alpha. */
export function readPng(path) {
  const file = readFileSync(path);
  if (!file.subarray(0, SIGNATURE.length).equals(SIGNATURE)) throw new Error(`${path} is not a PNG file`);
  const chunks = readChunks(file);
  const find = (type) => chunks.find((chunk) => chunk.type === type)?.data;
  const header = find("IHDR");
  const [width, height] = [header.readUInt32BE(0), header.readUInt32BE(4)];
  const [depth, colorType, , , interlace] = header.subarray(8);
  if (interlace !== 0 || (depth !== 8 && colorType !== PALETTE)) {
    throw new Error(`${path}: save it with 8 bits per colour and without interlacing`);
  }
  const channels = CHANNELS[colorType];
  const data = inflateSync(Buffer.concat(chunks.filter(({ type }) => type === "IDAT").map((chunk) => chunk.data)));
  const rows = unfilter(data, height, Math.ceil((width * channels * depth) / 8), Math.max(1, (channels * depth) / 8));
  const [palette, transparency] = [find("PLTE"), find("tRNS")];

  const getPixel = (x, y) => {
    if (colorType === PALETTE) {
      const bit = x * depth;
      const index = (rows[y][bit >> 3] >> (8 - depth - (bit & 7))) & ((1 << depth) - 1);
      return [...palette.subarray(index * 3, index * 3 + 3), transparency?.[index] ?? 255];
    }
    const values = [...rows[y].subarray(x * channels, (x + 1) * channels)];
    if (channels <= 2) return [values[0], values[0], values[0], values[1] ?? 255];
    return [...values.slice(0, 3), values[3] ?? 255];
  };
  return { width, height, getPixel };
}

/** Square frames below each other. `paint(x, y, frame)` gives three or four values. */
export function makePng(frames, paint, size = 16) {
  const hasAlpha = paint(0, 0, 0).length === 4;
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const [length, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
    length.writeUInt32BE(data.length);
    sum.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, sum]);
  };
  const header = Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 8, hasAlpha ? 6 : 2, 0, 0, 0]);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size * frames, 4);
  const rows = Array.from({ length: size * frames }, (_, y) => [0, ...Array.from({ length: size }, (_, x) => paint(x, y % size, Math.floor(y / size))).flat()]);
  return Buffer.concat([SIGNATURE, chunk("IHDR", header), chunk("IDAT", deflateSync(Buffer.from(rows.flat()))), chunk("IEND", Buffer.alloc(0))]);
}
