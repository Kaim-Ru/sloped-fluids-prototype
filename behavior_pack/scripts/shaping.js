// Gives every cell the shape that fits its neighbours. Changes stay in the grid until a whole
// wave has been worked out and are then written at once, because a half written wave would
// show gaps.
import { LiquidType, world } from "@minecraft/server";
import { SOURCE_STEPS } from "./heights.js";
import { NO_PLACEMENT, OPEN, toShownLevel } from "./grid.js";
import { findCellPlacement, getLevel, getPermutation } from "./surface.js";

const AIR = "minecraft:air";
/** The clock is only looked at after this many cells. */
export const CELLS_PER_CHECK = 16;
/** A cell with fewer steps cannot have a neighbour that is too low. */
const LOWEST_CLIFF = 3;

/** Torches, grass and the like drop their items when the fluid takes their place. */
function dropLoot(block) {
  if (!block.liquidSpreadCausesSpawn(LiquidType.Water)) return;
  for (const item of world.getLootTableManager().generateLootFromBlock(block) ?? []) {
    block.dimension.spawnItem(item, block.center());
  }
}

export class Shaping {
  /** Cells whose shape has to be worked out. */
  #reshaped = [];
  #done = 0;
  /** Cells to write and what they will show. */
  #planned = [];
  #isRaisingDone = false;
  /**
   * While fluid flows, a cell can be much lower than its neighbour for a moment. Such steep
   * shapes have no model, so these cells are shown higher than they are: steps by cell.
   */
  #raised = new Map();

  constructor(grid) {
    this.grid = grid;
  }

  get hasWork() {
    return this.#reshaped.length > 0;
  }

  reshape(id) {
    if (this.grid.isReshaped[id] === 0 && this.grid.mayHaveFluid(id)) {
      this.grid.isReshaped[id] = 1;
      this.#reshaped.push(id);
    }
  }

  #reshapeRow(id) {
    this.reshape(id);
    this.reshape(this.grid.west(id));
    this.reshape(this.grid.east(id));
  }

  /** The corners of a cell depend on the eight around it. */
  reshapeAround(id) {
    this.#reshapeRow(id);
    this.#reshapeRow(this.grid.north(id));
    this.#reshapeRow(this.grid.south(id));
  }

  /** Every cell that is shown higher than it is, to take over into an emptied grid. */
  takeRaised() {
    const positions = [...this.#raised].map(([id, steps]) => [this.grid.getX(id), this.grid.getY(id), this.grid.getZ(id), steps]);
    this.#raised.clear();
    return positions;
  }

  restoreRaised(positions) {
    for (const [x, y, z, steps] of positions) this.#raised.set(this.grid.find(x, y, z), steps);
  }

  /** Raises cells until no two neighbours differ by more than one step. */
  #raiseLowCells() {
    const { grid } = this;
    const before = this.#raised;
    this.#raised = new Map();
    const waiting = this.#reshaped.slice();
    for (const id of before.keys()) {
      waiting.push(id, grid.north(id), grid.east(id), grid.south(id), grid.west(id));
    }
    // Grows while it is worked through
    for (let index = 0; index < waiting.length; index++) {
      const id = waiting[index];
      const steps = grid.getSteps(id);
      if (steps < LOWEST_CLIFF) continue;
      const lowest = Math.min(steps, SOURCE_STEPS) - 1;
      this.#raise(grid.north(id), lowest, waiting);
      this.#raise(grid.east(id), lowest, waiting);
      this.#raise(grid.south(id), lowest, waiting);
      this.#raise(grid.west(id), lowest, waiting);
    }
    for (const [id, steps] of before) {
      if (this.#raised.get(id) !== steps) this.reshapeAround(id);
    }
    for (const [id, steps] of this.#raised) {
      if (before.get(id) !== steps) this.reshapeAround(id);
    }
  }

  #raise(id, lowest, waiting) {
    const steps = this.grid.getSteps(id);
    if (steps > 0 && steps < lowest) {
      this.#raised.set(id, lowest);
      this.grid.steps[id] = lowest;
      waiting.push(id);
    }
  }

  /** Works out shapes until `deadline`. Returns whether none are left. */
  plan(deadline) {
    if (!this.#isRaisingDone) {
      this.#raiseLowCells();
      this.#isRaisingDone = true;
    }
    const { grid } = this;
    const reshaped = this.#reshaped;
    while (this.#done < reshaped.length) {
      if (this.#done % CELLS_PER_CHECK === 0 && Date.now() >= deadline) return false;
      const id = reshaped[this.#done++];
      grid.isReshaped[id] = 0;
      const cell = grid.get(id);
      if (cell >= 0) {
        const raisedSteps = this.#raised.get(id);
        const placement = findCellPlacement(grid, id, raisedSteps === undefined ? toShownLevel(cell) : SOURCE_STEPS - raisedSteps);
        if (placement !== grid.placement[id]) {
          this.#planned.push(id, placement);
        } else {
          this.#rememberLevel(id, placement);
        }
      } else if (grid.placement[id] !== NO_PLACEMENT) {
        this.#planned.push(id, NO_PLACEMENT);
      }
    }
    // What a cell is shown as is not how high it is
    for (const id of this.#raised.keys()) grid.forgetSteps(id);
    this.#reshaped = [];
    this.#done = 0;
    return true;
  }

  /** Writes the planned wave and returns how many blocks were changed. */
  write() {
    const planned = this.#planned;
    let writes = 0;
    for (let index = 0; index < planned.length; index += 2) {
      if (this.#writeCell(planned[index], planned[index + 1])) writes++;
    }
    this.#planned = [];
    this.#isRaisingDone = false;
    return writes;
  }

  #getBlock(id) {
    const known = this.grid.blocks.get(id);
    if (known?.isValid) return known;
    const block = this.grid.readBlock(id);
    if (block) this.grid.blocks.set(id, block);
    return block;
  }

  #writeCell(id, placement) {
    const { grid } = this;
    const block = this.#getBlock(id);
    const wasFluid = grid.placement[id] !== NO_PLACEMENT;
    const isAsKnown = block !== undefined && (wasFluid ? block.typeId === grid.type : block.isAir || (block.typeId !== grid.type && grid.classify(block) === OPEN));
    if (!isAsKnown) {
      // Somebody else was faster
      grid.forget(id);
      return false;
    }
    grid.placement[id] = placement;
    grid.writtenAt[id] = grid.now;
    if (placement === NO_PLACEMENT) {
      grid.realLevels.delete(grid.getKey(id));
      block.setType(AIR);
      return true;
    }
    this.#rememberLevel(id, placement);
    if (!wasFluid && !block.isAir) dropLoot(block);
    block.setPermutation(getPermutation(grid.type, placement));
    return true;
  }

  #rememberLevel(id, placement) {
    const { realLevels, fluid } = this.grid;
    if (getLevel(placement) !== toShownLevel(fluid[id])) {
      realLevels.set(this.grid.getKey(id), { placement, level: fluid[id] });
    } else if (realLevels.size > 0) {
      realLevels.delete(this.grid.getKey(id));
    }
  }
}
