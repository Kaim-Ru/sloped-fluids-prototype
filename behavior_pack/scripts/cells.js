// The blocks the fluid looks at. Reading one takes about 8 microseconds, so what was
// read is kept for a moment. Changes stay here until a whole wave has been worked out
// and are then written at once, because a half written wave would show gaps.
import { BlockVolume, LiquidType, system, world } from "@minecraft/server";
import { FALLING_STEPS, SOURCE_STEPS, getCornerSteps } from "./heights.js";
import { FLUID, findPlacement, getPermutation, readLevel, readPlacement } from "./surface.js";

/** Levels as in vanilla: 0 is a source, 1 to 7 is flowing, 8 has the fluid above it. */
export const SOURCE = 0;
export const FALLING = 8;
/** What a cell without the fluid is. */
export const OPEN = -1;
export const BLOCKED = -2;
export const UNLOADED = -3;

/** What was read is trusted for one to two times this long, unless a change is reported. */
const TRUSTED_TICKS = 40;
/** Neighbours hear about a change this much later at most. */
const REPORT_DELAY_TICKS = 2;
const AROUND = [-1, 0, 1];
const SIDES = [[0, -1], [1, 0], [0, 1], [-1, 0]];
const AIR = "minecraft:air";

export const isFluid = (cell) => cell >= SOURCE;

/** 20 bits for x and z each and 9 for the height fit into a safe integer. */
export const toKey = (x, y, z) => ((x & 0xfffff) * 0x100000 + (z & 0xfffff)) * 512 + (y + 64);

/** Block types that have turned out to stop the fluid. */
const blockingTypes = new Set();

/** What a block other than the fluid is. */
function classify(block) {
  if (block.isAir) return OPEN;
  if (block.isLiquid) return BLOCKED;
  if (!block.isLiquidBlocking(LiquidType.Water)) return OPEN;
  blockingTypes.add(block.typeId);
  return BLOCKED;
}

/** Torches, grass and the like drop their items when the fluid takes their place. */
function dropLoot(block) {
  if (!block.liquidSpreadCausesSpawn(LiquidType.Water)) return;
  for (const item of world.getLootTableManager().generateLootFromBlock(block) ?? []) {
    block.dimension.spawnItem(item, block.center());
  }
}

export class Cells {
  #dimension;
  #heightRange;
  #cells = new Map();
  #olderCells = new Map();
  #renewedAt = 0;
  /** When a block was last written here. */
  #writtenAt = new Map();
  /** The placement of the cells whose block is known. */
  #shown = new Map();
  /**
   * While fluid flows, a cell can be much lower than its neighbour for a moment. Such steep
   * shapes have no model, so these cells are shown higher than they are.
   */
  #raised = new Map();
  #isRaisingDone = false;
  /**
   * The real level of blocks that show another one. If this is lost on a restart, the
   * next update of the cell corrects its level.
   */
  #realLevels = new Map();
  /** Levels of this wave that no block shows yet. */
  #changes = new Map();
  /** Cells whose shape has to be worked out, and those where that is done. */
  #reshaped = new Map();
  #planned = new Map();
  /** Heights during the planning. */
  #steps = new Map();

  constructor(dimension) {
    this.#dimension = dimension;
    this.#heightRange = dimension.heightRange;
  }

  #readBlock(x, y, z) {
    try {
      return this.#dimension.getBlock({ x, y, z });
    } catch {
      return undefined;
    }
  }

  #readLevel(key, permutation) {
    const real = this.#realLevels.get(key);
    return real?.placement === readPlacement(permutation) ? real.level : readLevel(permutation);
  }

  #readCell(key, x, y, z) {
    const block = this.#readBlock(x, y, z);
    if (!block) return UNLOADED;
    if (block.typeId === FLUID) return this.#readLevel(key, block.permutation);
    this.#realLevels.delete(key);
    return classify(block);
  }

  /** Call this once per tick before anything else. */
  forgetOldCells() {
    const age = system.currentTick - this.#renewedAt;
    if (age >= TRUSTED_TICKS) {
      this.#olderCells = age < 2 * TRUSTED_TICKS ? this.#cells : new Map();
      this.#cells = new Map();
      this.#shown.clear();
      this.#writtenAt.clear();
      this.#renewedAt = system.currentTick;
    }
  }

  forget(x, y, z) {
    const key = toKey(x, y, z);
    this.#cells.delete(key);
    this.#olderCells.delete(key);
    this.#shown.delete(key);
  }

  /**
   * Whether every block in a square is of a type that stops the fluid. One such question
   * is as fast as reading three blocks.
   */
  isFloorClosed(x, y, z, radius) {
    if (y < this.#heightRange.min) return true;
    const square = new BlockVolume({ x: x - radius, y, z: z - radius }, { x: x + radius, y, z: z + radius });
    try {
      return !this.#dimension.containsBlock(square, { excludeTypes: [...blockingTypes] });
    } catch {
      return false;
    }
  }

  /**
   * Whether a reported change was made here. Comparing it with what the cell is known to be
   * would not do: the cell may have been read again before the change was reported.
   */
  isOwnChange(x, y, z, permutation) {
    const key = toKey(x, y, z);
    if (!(this.#writtenAt.get(key) >= system.currentTick - REPORT_DELAY_TICKS)) return false;
    const cell = this.#cells.get(key);
    if (permutation.type.id === FLUID) return cell === this.#readLevel(key, permutation);
    return cell === OPEN && permutation.type.id === AIR;
  }

  /** What a cell is, including what this wave has made of it. */
  get(x, y, z) {
    if (y < this.#heightRange.min || y >= this.#heightRange.max) return BLOCKED;
    const key = toKey(x, y, z);
    let cell = this.#changes.get(key) ?? this.#cells.get(key) ?? this.#olderCells.get(key);
    if (cell === undefined) {
      cell = this.#readCell(key, x, y, z);
      this.#cells.set(key, cell);
    }
    return cell;
  }

  set(x, y, z, cell) {
    const key = toKey(x, y, z);
    const appearsOrVanishes = isFluid(cell) !== isFluid(this.get(x, y, z));
    this.#changes.set(key, cell);
    this.reshapeAround(x, y, z, appearsOrVanishes);
  }

  reshape(x, y, z) {
    this.#reshaped.set(toKey(x, y, z), [x, y, z]);
  }

  /** The corners of a cell depend on the eight around it and on what lies on top of those. */
  reshapeAround(x, y, z, withBelow) {
    for (const height of withBelow ? [y, y - 1] : [y]) {
      for (const dx of AROUND) {
        for (const dz of AROUND) {
          const key = toKey(x + dx, height, z + dz);
          if (!this.#reshaped.has(key)) {
            this.#reshaped.set(key, [x + dx, height, z + dz]);
          }
        }
      }
    }
  }

  getSteps(x, y, z) {
    const key = toKey(x, y, z);
    let steps = this.#steps.get(key);
    if (steps === undefined) {
      steps = this.#findSteps(x, y, z);
      this.#steps.set(key, steps);
    }
    return steps;
  }

  #findSteps(x, y, z) {
    const cell = this.get(x, y, z);
    if (!isFluid(cell)) return cell === OPEN ? 0 : -1;
    if (isFluid(this.get(x, y + 1, z))) return FALLING_STEPS;
    return cell === FALLING ? SOURCE_STEPS : SOURCE_STEPS - cell;
  }

  /** Raises cells until no two neighbours differ by more than one step. */
  #raiseLowCells() {
    const before = this.#raised;
    this.#raised = new Map();
    this.#steps.clear();
    const waiting = [...this.#reshaped.values()];
    for (const { position: [x, y, z] } of before.values()) {
      waiting.push([x, y, z], ...SIDES.map(([dx, dz]) => [x + dx, y, z + dz]));
    }
    // Grows while it is worked through
    for (const [x, y, z] of waiting) {
      const lowest = Math.min(this.getSteps(x, y, z), SOURCE_STEPS) - 1;
      if (lowest < 2) continue;
      for (const [dx, dz] of SIDES) {
        const position = [x + dx, y, z + dz];
        const steps = this.getSteps(...position);
        if (steps > 0 && steps < lowest) {
          const key = toKey(...position);
          this.#raised.set(key, { position, steps: lowest });
          this.#steps.set(key, lowest);
          waiting.push(position);
        }
      }
    }
    for (const [key, { position, steps }] of [...before, ...this.#raised]) {
      if (before.get(key)?.steps !== steps || this.#raised.get(key)?.steps !== steps) {
        this.reshapeAround(...position, false);
      }
    }
  }

  /** Works out shapes until `deadline`. Returns whether none are left. */
  planSurface(deadline) {
    if (!this.#isRaisingDone) {
      this.#raiseLowCells();
      this.#isRaisingDone = true;
    }
    for (const [key, position] of this.#reshaped) {
      if (Date.now() >= deadline) return false;
      this.#reshaped.delete(key);
      const [x, y, z] = position;
      const cell = this.get(x, y, z);
      if (isFluid(cell)) {
        const raised = this.#raised.get(key);
        const shownLevel = raised ? SOURCE_STEPS - raised.steps : cell;
        const placement = findPlacement(shownLevel, getCornerSteps((dx, dz) => this.getSteps(x + dx, y, z + dz)));
        if (this.#changes.has(key) || this.#shown.get(key) !== placement) {
          this.#planned.set(key, { position, placement, level: cell });
        }
      } else if (this.#changes.has(key)) {
        this.#planned.set(key, { position });
      }
    }
    this.#steps.clear();
    return true;
  }

  /** Writes the planned wave and returns how many blocks were changed. */
  write() {
    let writes = 0;
    for (const [key, { position, placement, level }] of this.#planned) {
      const isWritten = placement === undefined ? this.#remove(key, ...position) : this.#show(key, ...position, placement, level);
      writes += isWritten ? 1 : 0;
    }
    this.#planned.clear();
    this.#changes.clear();
    this.#isRaisingDone = false;
    return writes;
  }

  #show(key, x, y, z, placement, level) {
    const block = this.#readBlock(x, y, z);
    if (!block) return false;
    if (block.typeId === FLUID) {
      if (readPlacement(block.permutation) === placement) {
        this.#remember(key, placement, level, block.permutation);
        return false;
      }
    } else if (!this.#changes.has(key) || classify(block) !== OPEN) {
      // Somebody else was faster
      this.forget(x, y, z);
      return false;
    } else if (!block.isAir) {
      dropLoot(block);
    }
    const permutation = getPermutation(placement);
    this.#remember(key, placement, level, permutation);
    this.#writtenAt.set(key, system.currentTick);
    block.setPermutation(permutation);
    return true;
  }

  #remember(key, placement, level, permutation) {
    this.#shown.set(key, placement);
    this.#cells.set(key, level);
    if (readLevel(permutation) === level) {
      this.#realLevels.delete(key);
    } else {
      this.#realLevels.set(key, { placement, level });
    }
  }

  #remove(key, x, y, z) {
    this.#shown.delete(key);
    this.#realLevels.delete(key);
    const block = this.#readBlock(x, y, z);
    if (block?.typeId !== FLUID) {
      this.forget(x, y, z);
      return false;
    }
    this.#cells.set(key, OPEN);
    this.#writtenAt.set(key, system.currentTick);
    block.setType(AIR);
    return true;
  }
}
