// What a fluid knows about the blocks around it, in arrays of 16x16x16 cells ("sections").
// The number of a cell is its section * 4096 + y * 256 + z * 16 + x. Calls into the game and
// lookups in maps are slow, plain arrays are not, so nearly everything here avoids the former.
import { BlockVolume, LiquidType } from "@minecraft/server";
import { forgetDistances, isDrop, isPassable } from "./drops.js";
import { FALLING_STEPS, SOURCE_STEPS } from "./heights.js";
import { getReactiveTypes } from "./reactions.js";
import { readPlacement, getLevel } from "./surface.js";

/**
 * Levels as in vanilla: 0 is a source and 1 to 7 is flowing. With the fluid above it, a cell
 * has the level of that one plus 8. So when a stream runs dry, all of the fall below it does
 * at once. Blocks only show that they fall, as all of these look the same.
 */
export const SOURCE = 0;
export const FALLING = 8;
export const toShownLevel = (cell) => Math.min(cell, FALLING);
export const toFallingLevel = (above) => (above >= FALLING ? above : above + FALLING);
/** What a cell without the fluid is. */
export const OPEN = -1;
export const BLOCKED = -2;
export const UNLOADED = -3;
/** Blocked as well, but something may happen where the fluid touches it. */
export const REACTIVE = -4;

const UNKNOWN = 0;
const NO_FLUID = -1;
export const NO_PLACEMENT = -1;
const NO_STEPS = -9;

const SECTION_CELLS = 4096;
const LAYER_CELLS = 256;
const LAYERS = 16;
const TILES_PER_LAYER = 16;
/** Sizes of the squares that are asked about at once before single blocks are read. */
const SQUARE_SIZES = [16, 8, 4];
const AIR = "minecraft:air";
const LINKS = 6;
const [NORTH, EAST, SOUTH, WEST, UP, DOWN] = [0, 1, 2, 3, 4, 5];
const LINK_OFFSETS = [[0, 0, -1], [1, 0, 0], [0, 0, 1], [-1, 0, 0], [0, 1, 0], [0, -1, 0]];
/** From the edge of a section to the same row of the next one. */
const LINK_STEPS = [240, -15, -240, 15, -3840, 3840];

/** 20 bits for x and z each and 9 for the height fit into a safe integer. */
export const toKey = (x, y, z) => ((x & 0xfffff) * 0x100000 + (z & 0xfffff)) * 512 + (y + 64);

const grow = (Type, old, length) => {
  const array = new Type(length);
  if (old) array.set(old);
  return array;
};

export class Grid {
  /** `settings` are those in `fluids.js`. */
  constructor(dimension, settings) {
    this.dimension = dimension;
    this.settings = settings;
    this.type = settings.id;
    this.reactiveTypes = getReactiveTypes(settings.id);
    /**
     * Block types that always stop the fluid. Whole squares of these can be found at once. With
     * blocks of addons it can depend on the state.
     */
    this.blockingTypes = new Set();
    this.heightRange = dimension.heightRange;
    /**
     * The real level of blocks that show another one, by position. If this is lost on a
     * restart, the next update of the cell corrects its level.
     */
    this.realLevels = new Map();
    this.capacity = 0;
    /** Set by the engine in every tick. */
    this.now = 1;
    this.clear();
    this.#reserve(32);
  }

  /** Forgets everything. Cell numbers from before are no longer valid. */
  clear() {
    this.sectionCount = 0;
    this.sections = new Map();
    /** Handles of blocks that are or were the fluid, as getting one takes longer than using it. */
    this.blocks = new Map();
  }

  #reserve(capacity) {
    const cells = capacity * SECTION_CELLS;
    this.capacity = capacity;
    /** The level of cells with the fluid. Every change to these is reported. */
    this.fluid = grow(Int8Array, this.fluid, cells);
    /** What the others are. This is only trusted for a while. */
    this.terrain = grow(Int8Array, this.terrain, cells);
    /** How high a cell counts for the corners around it. */
    this.steps = grow(Int8Array, this.steps, cells);
    this.placement = grow(Int16Array, this.placement, cells);
    /** Whether something next to a cell has changed since it was updated. */
    this.isOutdated = grow(Uint8Array, this.isOutdated, cells);
    /** The last tick that a cell was told to flow in. */
    this.queuedFor = grow(Int32Array, this.queuedFor, cells);
    this.writtenAt = grow(Int32Array, this.writtenAt, cells);
    /** See `drops.js`: marks of the search, and its answers plus 1. */
    this.visit = grow(Int32Array, this.visit, cells);
    this.dropDistance = grow(Uint8Array, this.dropDistance, cells);
    this.isReshaped = grow(Uint8Array, this.isReshaped, cells);
    this.links = grow(Int32Array, this.links, capacity * LINKS);
    this.origins = grow(Int32Array, this.origins, capacity * 3);
    this.readAt = grow(Int32Array, this.readAt, capacity);
    /** For each 4x4 square of a layer, how many of `SQUARE_SIZES` have been asked about. */
    this.asked = grow(Uint8Array, this.asked, capacity * LAYERS * TILES_PER_LAYER);
    /** The same squares: 1 for those with a gap, 2 for those that are blocked everywhere. */
    this.closed = grow(Uint8Array, this.closed, capacity * LAYERS * TILES_PER_LAYER);
    /** The same squares, where all fluid is known. */
    this.scanned = grow(Uint8Array, this.scanned, capacity * LAYERS * TILES_PER_LAYER);
  }

  #findSection(x, y, z) {
    const key = toKey(x >> 4, y >> 4, z >> 4);
    let section = this.sections.get(key);
    if (section !== undefined) return section;
    if (this.sectionCount === this.capacity) this.#reserve(this.capacity * 2);
    section = this.sectionCount++;
    this.sections.set(key, section);
    const [start, end] = [section * SECTION_CELLS, (section + 1) * SECTION_CELLS];
    this.fluid.fill(NO_FLUID, start, end);
    this.placement.fill(NO_PLACEMENT, start, end);
    this.isOutdated.fill(0, start, end);
    this.queuedFor.fill(0, start, end);
    this.writtenAt.fill(0, start, end);
    this.visit.fill(0, start, end);
    this.isReshaped.fill(0, start, end);
    this.dropDistance.fill(0, start, end);
    this.links.fill(-1, section * LINKS, (section + 1) * LINKS);
    this.scanned.fill(0, section * LAYERS * TILES_PER_LAYER, (section + 1) * LAYERS * TILES_PER_LAYER);
    this.origins.set([x & ~15, y & ~15, z & ~15], section * 3);
    this.#forgetTerrain(section);
    return section;
  }

  #forgetTerrain(section) {
    const [start, end] = [section * SECTION_CELLS, (section + 1) * SECTION_CELLS];
    const y = this.origins[section * 3 + 1];
    const isOutside = y < this.heightRange.min || y >= this.heightRange.max;
    this.terrain.fill(isOutside ? BLOCKED : UNKNOWN, start, end);
    this.steps.fill(NO_STEPS, start, end);
    this.asked.fill(0, section * LAYERS * TILES_PER_LAYER, (section + 1) * LAYERS * TILES_PER_LAYER);
    this.closed.fill(0, section * LAYERS * TILES_PER_LAYER, (section + 1) * LAYERS * TILES_PER_LAYER);
    this.readAt[section] = 0;
  }

  /** Terrain that nobody reports changes of is read again after a while. */
  forgetOldTerrain(age) {
    let isAnyOld = false;
    for (let section = 0; section < this.sectionCount; section++) {
      if (this.readAt[section] !== 0 && this.now - this.readAt[section] >= age) {
        this.#forgetTerrain(section);
        isAnyOld = true;
      }
    }
    if (isAnyOld) this.dropDistance.fill(0, 0, this.sectionCount * SECTION_CELLS);
  }

  find(x, y, z) {
    return this.#findSection(x, y, z) * SECTION_CELLS + (y & 15) * 256 + (z & 15) * 16 + (x & 15);
  }

  getX(id) {
    return this.origins[(id >> 12) * 3] + (id & 15);
  }
  getY(id) {
    return this.origins[(id >> 12) * 3 + 1] + ((id >> 8) & 15);
  }
  getZ(id) {
    return this.origins[(id >> 12) * 3 + 2] + ((id >> 4) & 15);
  }

  #cross(id, link) {
    const section = id >> 12;
    let next = this.links[section * LINKS + link];
    if (next < 0) {
      const [dx, dy, dz] = LINK_OFFSETS[link];
      const [x, y, z] = this.origins.subarray(section * 3, section * 3 + 3);
      next = this.#findSection(x + dx * 16, y + dy * 16, z + dz * 16);
      this.links[section * LINKS + link] = next;
    }
    return next * SECTION_CELLS + (id & 4095) + LINK_STEPS[link];
  }

  north(id) {
    return (id & 240) !== 0 ? id - 16 : this.#cross(id, NORTH);
  }
  east(id) {
    return (id & 15) !== 15 ? id + 1 : this.#cross(id, EAST);
  }
  south(id) {
    return (id & 240) !== 240 ? id + 16 : this.#cross(id, SOUTH);
  }
  west(id) {
    return (id & 15) !== 0 ? id - 1 : this.#cross(id, WEST);
  }
  above(id) {
    return (id & 3840) !== 3840 ? id + 256 : this.#cross(id, UP);
  }
  below(id) {
    return (id & 3840) !== 0 ? id - 256 : this.#cross(id, DOWN);
  }

  /** What a block other than the fluid is. */
  classify(block) {
    if (block.isAir) return OPEN;
    const { typeId } = block;
    if (this.reactiveTypes.has(typeId)) return REACTIVE;
    if (block.isLiquid) return BLOCKED;
    if (!block.isLiquidBlocking(LiquidType.Water)) return OPEN;
    if (!this.blockingTypes.has(typeId) && (typeId.startsWith("minecraft:") || Object.keys(block.permutation.getAllStates()).length === 0)) {
      this.blockingTypes.add(typeId);
    }
    return BLOCKED;
  }

  /** What a cell is: a level, or one of the values for cells without the fluid. */
  get(id) {
    const level = this.fluid[id];
    if (level >= 0) return level;
    const terrain = this.terrain[id];
    return terrain !== UNKNOWN ? terrain : this.#read(id);
  }

  set(id, cell) {
    const old = this.fluid[id] >= 0 ? this.fluid[id] : this.terrain[id];
    if (isPassable(old) !== isPassable(cell)) forgetDistances(this, id);
    if (isDrop(old) !== isDrop(cell)) forgetDistances(this, this.above(id));
    this.#put(id, cell);
  }

  #put(id, cell) {
    if (cell >= 0) {
      this.fluid[id] = cell;
    } else {
      this.fluid[id] = NO_FLUID;
      this.terrain[id] = cell;
    }
    this.steps[id] = NO_STEPS;
    this.steps[this.below(id)] = NO_STEPS;
  }

  /** The cell is read again when it is needed the next time. */
  forget(id) {
    forgetDistances(this, id);
    forgetDistances(this, this.above(id));
    this.#put(id, OPEN);
    this.terrain[id] = UNKNOWN;
    this.placement[id] = NO_PLACEMENT;
    const tile = (id >> 8) * TILES_PER_LAYER + this.#getTile(id);
    this.asked[tile] = SQUARE_SIZES.length;
    this.closed[tile] = 0;
    this.scanned[tile] = 0;
  }

  #getTile(id) {
    return ((id >> 4) & 12) | ((id >> 2) & 3);
  }

  readBlock(id) {
    try {
      return this.dimension.getBlock({ x: this.getX(id), y: this.getY(id), z: this.getZ(id) });
    } catch {
      return undefined;
    }
  }

  #read(id) {
    const section = id >> 12;
    if (this.readAt[section] === 0) this.readAt[section] = this.now;
    const block = this.readBlock(id);
    if (!block) {
      this.terrain[id] = UNLOADED;
      return UNLOADED;
    }
    if (block.typeId === this.type) {
      const placement = readPlacement(block.permutation);
      const real = this.realLevels.get(this.getKey(id));
      this.placement[id] = placement;
      this.blocks.set(id, block);
      this.#put(id, real?.placement === placement ? real.level : getLevel(placement));
      return this.fluid[id];
    }
    const terrain = this.classify(block);
    this.terrain[id] = terrain;
    if (block.isAir || this.blockingTypes.has(block.typeId)) this.#readSquares(id, terrain);
    return terrain;
  }

  getKey(id) {
    return toKey(this.getX(id), this.getY(id), this.getZ(id));
  }

  /** Looks whether a whole square around a cell is like it. One such question takes as long as reading three blocks. */
  #readSquares(id, terrain) {
    const tiles = (id >> 8) * TILES_PER_LAYER;
    for (let stage = this.asked[tiles + this.#getTile(id)]; stage < SQUARE_SIZES.length; stage++) {
      const size = SQUARE_SIZES[stage];
      const corner = id & ~((size - 1) * 17);
      for (let z = 0; z < size; z += 4) {
        for (let x = 0; x < size; x += 4) this.asked[tiles + this.#getTile(corner + z * 16 + x)] = stage + 1;
      }
      const from = { x: this.getX(corner), y: this.getY(corner), z: this.getZ(corner) };
      const square = new BlockVolume(from, { x: from.x + size - 1, y: from.y, z: from.z + size - 1 });
      if (terrain === OPEN ? this.#readOpenSquare(square, corner, size) : this.#readBlockedSquare(square, corner, size)) return;
    }
  }

  #readBlockedSquare(square, corner, size) {
    if (this.dimension.containsBlock(square, { excludeTypes: [...this.blockingTypes] })) return false;
    this.#fillTerrain(corner, size, BLOCKED);
    return true;
  }

  #readOpenSquare(square, corner, size) {
    if (this.dimension.containsBlock(square, { excludeTypes: [AIR, this.type] })) return false;
    // Fluid that was there before may not be known yet. Later on, every change to it is reported.
    const unknown = [];
    if (!this.#isScanned(corner, size)) {
      for (const { x, z } of this.dimension.getBlocks(square, { includeTypes: [this.type] }).getBlockLocationIterator()) {
        const id = corner + (z - square.from.z) * 16 + (x - square.from.x);
        // Fluid that is about to vanish still has its block, and a placement
        if (this.fluid[id] < 0 && this.placement[id] === NO_PLACEMENT) unknown.push(id);
      }
    }
    this.#fillTerrain(corner, size, OPEN);
    for (const id of unknown) {
      this.terrain[id] = UNKNOWN;
      // Until somebody needs this cell, only another look can tell that it is not open
      this.scanned[(id >> 8) * TILES_PER_LAYER + this.#getTile(id)] = 0;
    }
    return true;
  }

  /** Whether all fluid of a square is known. From now on it counts as such. */
  #isScanned(corner, size) {
    let isScanned = true;
    for (let z = 0; z < size; z += 4) {
      for (let x = 0; x < size; x += 4) {
        const tile = (corner >> 8) * TILES_PER_LAYER + this.#getTile(corner + z * 16 + x);
        if (this.scanned[tile] === 0) isScanned = false;
        this.scanned[tile] = 1;
      }
    }
    return isScanned;
  }

  #fillTerrain(corner, size, terrain) {
    for (let row = 0; row < size; row++) {
      this.terrain.fill(terrain, corner + row * 16, corner + row * 16 + size);
    }
  }

  /** Whether all blocks of the 4x4 square that a cell is in stop the fluid. */
  isTileClosed(id) {
    const tile = (id >> 8) * TILES_PER_LAYER + this.#getTile(id);
    if (this.closed[tile] === 0) this.closed[tile] = this.#findOpenCell(id & ~51) ? 1 : 2;
    return this.closed[tile] === 2;
  }

  #findOpenCell(corner) {
    for (let row = corner; row < corner + 64; row += 16) {
      for (let id = row; id < row + 4; id++) {
        if (this.get(id) !== BLOCKED) return true;
      }
    }
    return false;
  }

  getSteps(id) {
    const known = this.steps[id];
    if (known !== NO_STEPS) return known;
    const cell = this.get(id);
    let steps;
    if (cell < 0) {
      steps = cell === OPEN ? 0 : -1;
    } else if (this.get(this.above(id)) >= 0) {
      steps = FALLING_STEPS;
    } else {
      steps = cell >= FALLING ? SOURCE_STEPS : SOURCE_STEPS - cell;
    }
    this.steps[id] = steps;
    return steps;
  }

  /** Whether a cell has the fluid, or its block may still show it. */
  mayHaveFluid(id) {
    return this.fluid[id] >= 0 || this.placement[id] !== NO_PLACEMENT || this.terrain[id] === UNKNOWN;
  }

  forgetSteps(id) {
    this.steps[id] = NO_STEPS;
  }
}
