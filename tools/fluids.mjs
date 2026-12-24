// Reads the fluids in fluids/, checks them and fills in what is left out. README.md has a table
// of the settings.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { getBucketColors, getLightColors, getTypicalColors, isOpaque, makeFluidTextures, readPicture } from "./fluid-textures.mjs";
import { expandEffects } from "./effects.mjs";
import { expandReactions } from "./reactions.mjs";

const THINNEST_LEVEL = 7;
const BRIGHTEST = 15;
const DEFAULTS = {
  flow: { ticks: 5, range: THINNEST_LEVEL, isRenewable: true, push: 1 },
  ticksPerFrame: 2,
  stillTicksPerFrame: 2,
  fog: { color: "#256087", start: 0.4, end: 15 },
  veil: { from: 0.5, to: 0.2, seconds: 3 },
  light: 0,
  extinguishesFire: true,
  effects: "water",
  reactions: [],
};
export const LANGUAGES = ["en_US", "ja_JP"];
const toBucketName = { en_US: (name) => `Bucket of ${name}`, ja_JP: (name) => `${name}入りバケツ` };

const isWhole = (value, least, most = Infinity) => Number.isInteger(value) && value >= least && value <= most;
const isNumber = (value, least) => typeof value === "number" && value >= least;
const isShare = (value) => isNumber(value, 0) && value <= 1;
/** What each setting has to be, and how to say it. */
const RULES = [
  [({ id }) => /^[a-z0-9_]+:[a-z0-9_]+$/.test(id) && !id.startsWith("minecraft:"), '"id" has to look like "my_addon:oil"'],
  [({ flow }) => isWhole(flow.ticks, 1), '"flow.ticks" has to be a whole number from 1'],
  [({ flow }) => isWhole(flow.range, 1, THINNEST_LEVEL), `"flow.range" has to be a whole number from 1 to ${THINNEST_LEVEL}`],
  [({ flow }) => isNumber(flow.push, 0), '"flow.push" has to be a number from 0'],
  [({ ticksPerFrame }) => isWhole(ticksPerFrame, 1), '"ticksPerFrame" has to be a whole number from 1'],
  [({ stillTicksPerFrame }) => isWhole(stillTicksPerFrame, 1), '"stillTicksPerFrame" has to be a whole number from 1'],
  [({ fog }) => /^#[0-9a-f]{6}$/i.test(fog.color), '"fog.color" has to look like "#256087"'],
  [({ fog }) => isNumber(fog.start, 0) && isNumber(fog.end, 0) && fog.start < fog.end, '"fog.start" has to be a number from 0, and "fog.end" a larger one'],
  [({ veil }) => isShare(veil.from) && isShare(veil.to), '"veil.from" and "veil.to" have to be numbers from 0 to 1'],
  [({ veil }) => isNumber(veil.seconds, 0), '"veil.seconds" has to be a number from 0'],
  [({ light }) => isWhole(light, 0, BRIGHTEST), `"light" has to be a whole number from 0 to ${BRIGHTEST}`],
  [({ reactions }) => Array.isArray(reactions), '"reactions" has to be a list'],
];

/** The settings with more settings in them. */
const GROUPS = ["flow", "fog", "veil"];

function findUnknown(given, known, path = "") {
  return Object.keys(given).flatMap((key) => {
    if (!(key in known)) return [`${path}${key}`];
    return GROUPS.includes(key) ? findUnknown(given[key], known[key], `${key}.`) : [];
  });
}

function readSettings(path) {
  const given = JSON.parse(readFileSync(path, "utf8"));
  const unknown = findUnknown(given, { id: "", name: {}, bucketName: {}, ...DEFAULTS });
  if (unknown.length > 0) throw new Error(`${path}: unknown setting ${unknown.join(", ")}`);
  const groups = Object.fromEntries(GROUPS.map((key) => [key, { ...DEFAULTS[key], ...given[key] }]));
  const settings = { ...DEFAULTS, ...given, ...groups };
  const broken = RULES.filter(([isRight]) => !isRight(settings)).map(([, message]) => message);
  if (broken.length > 0) throw new Error(`${path}: ${broken.join("; ")}`);
  try {
    return { ...settings, reactions: expandReactions(settings.reactions), effects: expandEffects(settings.effects) };
  } catch (error) {
    throw new Error(`${path}: ${error.message}`);
  }
}

/** One name for all languages, or one for each. English stands in for those that are missing. */
function fillNames(given, getDefault) {
  const names = typeof given === "string" ? { en_US: given } : given;
  return Object.fromEntries(LANGUAGES.map((language) => [language, names?.[language] ?? names?.en_US ?? getDefault(language)]));
}

function readFluid(folder) {
  const settings = readSettings(join(folder, "fluid.json"));
  const readIfThere = (name) => (existsSync(join(folder, name)) ? readPicture(join(folder, name)) : undefined);
  const pictures = { still: readPicture(join(folder, "still.png")), flow: readPicture(join(folder, "flow.png")), diagonal: readIfThere("diagonal.png") };
  const names = fillNames(settings.name, () => settings.id);
  return {
    ...settings,
    /** For the names of files and textures. */
    key: settings.id.replace(":", "_"),
    bucket: `${settings.id}_bucket`,
    names,
    bucketNames: fillNames(settings.bucketName, (language) => toBucketName[language](names[language])),
    textures: makeFluidTextures(pictures),
    isOpaque: isOpaque([pictures.still, pictures.flow]),
    bucketColors: getBucketColors(pictures),
    typicalColors: getTypicalColors(pictures.still, 10),
    lightColors: getLightColors(pictures.still, 3),
    bucketPicture: readIfThere("bucket.png"),
  };
}

export function readFluids(root) {
  const folders = readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map(({ name }) => join(root, name));
  const fluids = folders.map(readFluid);
  const repeated = fluids.find(({ key }, index) => fluids.findIndex((fluid) => fluid.key === key) !== index);
  if (repeated) throw new Error(`Two fluids have the id "${repeated.id}"`);
  return fluids;
}

