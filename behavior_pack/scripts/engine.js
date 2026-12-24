// Decides when cells are updated. Only cells near a change are, so still fluid costs
// nothing apart from a slow check that picks up what nobody reported.
import { system, world } from "@minecraft/server";
import { fluids } from "./fluids.js";
import { updateCell } from "./flow.js";
import { Grid, REACTIVE, SOURCE } from "./grid.js";
import { FALLING_STEPS, SOURCE_STEPS } from "./heights.js";
import { ChunkQueue, compareChunks } from "./queue.js";
import { react } from "./reactions.js";
import { CELLS_PER_CHECK, Shaping } from "./shaping.js";
import { findCellPlacement, getPermutation } from "./surface.js";

/** Working out a wave stops here and goes on in the next tick. Writing it is not divided. */
const TIME_LIMIT_MS = 15;
/** Terrain further away from the fluid than one block is read again after this time. */
const TRUSTED_TICKS = 20;
/** The arrays are emptied after so long without work, or when there are too many. */
const IDLE_TICKS = 200;
const MOST_SECTIONS = 1024;
/** Cells at the edge of the loaded chunks try again after this time. */
const RETRY_TICKS = 40;
/** Still fluid is checked this often at most, however much there is. One check takes about 1 ms. */
const CHECK_TICKS = 20;
/** Neighbours hear about a change this much later at most. */
const REPORT_DELAY_TICKS = 2;
/** The methods of the grid that lead to a neighbour. */
const NEIGHBORS = { Up: "above", Down: "below", North: "north", South: "south", East: "east", West: "west" };
/** The order in which vanilla tells the neighbours of a change. */
const NOTIFIED = ["west", "east", "south", "north", "above", "below"];

export const statistics = { ticks: 0, updates: 0, writes: 0, milliseconds: 0, longest: 0 };

/** One fluid in one dimension. */
class Flow {
  /** The fluid moves on so many ticks after its chunk was last ticked. */
  #delay;
  /** By chunk, and the same ones by section to find them faster. */
  #queues = new Map();
  #queueOfSection = [];
  /** Cells to look at once. In the queues they would change the order of the flow. */
  #checks = [];
  /** Changes made by others: positions, and the tick they were heard of. */
  #touched = [];
  /** When these were heard of, by position. */
  #heardAt = new Map();
  #lastHeard = 0;
  /**
   * The wave that is being worked out: its chunks, the one it has got to and the cells of that
   * one. A wave belongs to the tick it was due, even when it is late. Counting from now would
   * keep every delay for good.
   */
  #isWaveRunning = false;
  #waveTick = 0;
  #chunks = [];
  #queue = undefined;
  #cells = [];
  #done = 0;
  /** Cells of this wave that may touch something they react with. */
  #contacts = [];
  #lastWork = 0;
  #emptiedAt = 0;
  #checkedAt = 0;

  constructor(dimension, settings) {
    this.#delay = settings.ticks;
    this.grid = new Grid(dimension, settings);
    this.shaping = new Shaping(this.grid);
    this.change = this.change.bind(this);
  }

  #getQueue(id) {
    const section = id >> 12;
    let queue = this.#queueOfSection[section];
    if (queue) return queue;
    const chunkX = this.grid.getX(id) >> 4;
    const chunkZ = this.grid.getZ(id) >> 4;
    const key = `${chunkX},${chunkZ}`;
    queue = this.#queues.get(key);
    if (!queue) {
      queue = new ChunkQueue(chunkX, chunkZ);
      this.#queues.set(key, queue);
    }
    this.#queueOfSection[section] = queue;
    return queue;
  }

  #schedule(id, tick) {
    this.grid.isOutdated[id] = 1;
    this.#getQueue(id).add(tick, id);
  }

  /**
   * As in vanilla, a neighbour is only added when it does not wait for the same tick yet, but
   * the cell itself always is.
   */
  #scheduleAround(id, getTick) {
    const { grid } = this;
    for (const method of NOTIFIED) {
      const neighbor = grid[method](id);
      if (grid.get(neighbor) < 0) continue;
      grid.isOutdated[neighbor] = 1;
      const tick = getTick(this.#getQueue(neighbor));
      if (grid.queuedFor[neighbor] !== tick) this.#queueFlow(neighbor, tick);
    }
    if (grid.get(id) >= 0) this.#queueFlow(id, getTick(this.#getQueue(id)));
  }

  #queueFlow(id, tick) {
    this.grid.queuedFor[id] = tick;
    this.#schedule(id, tick);
  }

  /** A chunk that has not had its turn in this tick still counts from the one before. */
  #getFlowTick = (queue) => this.#waveTick + this.#delay - (compareChunks(queue, this.#queue) > 0 ? 1 : 0);

  change(id, cell) {
    const { grid, shaping } = this;
    const appearsOrVanishes = grid.fluid[id] >= 0 !== cell >= 0;
    grid.set(id, cell);
    shaping.reshapeAround(id);
    // Fluid on top makes the cell below higher
    if (appearsOrVanishes) shaping.reshapeAround(grid.below(id));
    if (appearsOrVanishes && cell >= 0) this.#contacts.push(id);
    this.#scheduleAround(id, this.#getFlowTick);
  }

  check(x, y, z) {
    const id = this.grid.find(x, y, z);
    this.shaping.reshape(id);
    this.grid.isOutdated[id] = 1;
    this.#checks.push(id);
  }

  isJustWritten(id) {
    const tick = this.grid.writtenAt[id];
    return tick !== 0 && tick >= this.grid.now - REPORT_DELAY_TICKS;
  }

  /** For the random ticks of all cells. */
  checkNowAndThen(x, y, z) {
    if (system.currentTick - this.#checkedAt < CHECK_TICKS) return;
    this.#checkedAt = system.currentTick;
    this.check(x, y, z);
  }

  /**
   * The block itself and all fluid around it tell of the same change, and not all in the same
   * tick. Each of these would make the cells there wait once more.
   */
  #isRepeated(id) {
    const { grid } = this;
    const { currentTick } = system;
    if (currentTick - this.#lastHeard > REPORT_DELAY_TICKS) this.#heardAt.clear();
    this.#lastHeard = currentTick;
    const key = grid.getKey(id);
    const isRecent = currentTick - this.#heardAt.get(key) <= REPORT_DELAY_TICKS;
    this.#heardAt.set(key, currentTick);
    if (!isRecent) return false;
    const known = grid.get(id);
    grid.forget(id);
    return grid.get(id) === known;
  }

  /** The surface around a change that did not come from here has to follow at once. */
  report(id) {
    const { grid } = this;
    if (this.#isRepeated(id)) return;
    grid.forget(id);
    // Whoever changed this may have changed the blocks around it too, and "/fill" does not tell
    for (const method of Object.values(NEIGHBORS)) {
      const neighbor = grid[method](id);
      if (!this.isJustWritten(neighbor) && !grid.isReshaped[neighbor]) grid.forget(neighbor);
    }
    this.#touched.push(id, system.currentTick);
  }

  /**
   * Nearly all of these changes were made here, and this is asked for each of them. So it only
   * looks at when a cell was written. If somebody changes the same block right after that,
   * writing it the next time will find out.
   */
  reportNeighbors(x, y, z, changes) {
    const { grid } = this;
    const id = grid.find(x, y, z);
    for (const { direction } of changes) {
      const neighbor = grid[NEIGHBORS[direction]](id);
      if (!this.isJustWritten(neighbor)) this.report(neighbor);
    }
  }

  /** Takes over what is due. The next wave only starts once this one can be seen. */
  #startWave() {
    const { grid, shaping } = this;
    const touched = this.#touched;
    this.#touched = [];
    for (let index = 0; index < touched.length; index += 2) {
      const id = touched[index];
      const tick = Math.max(touched[index + 1] + this.#delay, grid.now + 1);
      shaping.reshapeAround(id);
      shaping.reshapeAround(grid.below(id));
      this.#scheduleAround(id, () => tick);
      this.#contacts.push(id);
    }
    let nextTick = Infinity;
    for (const queue of this.#queues.values()) nextTick = Math.min(nextTick, queue.nextTick);
    // What was too much for one tick is still due then
    const waveTick = Math.max(nextTick, this.#waveTick + 1);
    if (waveTick <= grid.now) {
      this.#waveTick = waveTick;
      this.#chunks = [...this.#queues.values()].filter((queue) => queue.nextTick <= waveTick).sort(compareChunks);
    }
    if (this.#checks.length > 0 && this.#chunks.length === 0) this.#waveTick = grid.now;
    return this.#chunks.length > 0 || this.#checks.length > 0 || touched.length > 0;
  }

  /** Returns false when the time is up. */
  #runWave(deadline) {
    const { grid } = this;
    for (;;) {
      while (this.#done < this.#cells.length) {
        if (this.#done % CELLS_PER_CHECK === 0 && Date.now() >= deadline) return false;
        const id = this.#cells[this.#done++];
        // Without a change next to it since the last time, the answer would be the same
        if (grid.isOutdated[id] === 0) continue;
        grid.isOutdated[id] = 0;
        statistics.updates++;
        if (!updateCell(grid, id, this.change)) this.#schedule(id, grid.now + RETRY_TICKS);
      }
      this.#done = 0;
      if (this.#checks.length > 0) {
        this.#cells = [this.#checks.pop()];
        this.#contacts.push(this.#cells[0]);
        this.#queue = this.#getQueue(this.#cells[0]);
      } else if (this.#chunks.length > 0) {
        this.#queue = this.#chunks.shift();
        this.#cells = this.#queue.takeDue(this.#waveTick);
      } else {
        this.#cells = [];
        return true;
      }
    }
  }

  /** Only once a wave is written, so that reactions do not change the order of the flow. */
  #reactToContacts() {
    const { grid } = this;
    const contacts = this.#contacts;
    this.#contacts = [];
    for (const id of contacts) {
      const cell = grid.get(id);
      if (cell < 0 && cell !== REACTIVE) continue;
      for (const method of NOTIFIED) {
        const neighbor = grid[method](id);
        const other = grid.get(neighbor);
        if (cell >= 0 && other === REACTIVE) react(grid.type, grid.readBlock(id), grid.readBlock(neighbor));
        else if (cell === REACTIVE && other >= 0) react(grid.type, grid.readBlock(neighbor), grid.readBlock(id));
      }
    }
  }

  #getPosition(id) {
    return [this.grid.getX(id), this.grid.getY(id), this.grid.getZ(id)];
  }

  /** Every position where the fluid is not at rest. */
  getUnfinished() {
    const waiting = [...this.#queues.values()].flatMap((queue) => queue.cells);
    const touched = this.#touched.filter((_, index) => index % 2 === 0);
    const cells = new Set([...waiting, ...this.#checks, ...this.#cells.slice(this.#done), ...touched]);
    return [...cells].map((id) => this.#getPosition(id));
  }

  /** Starts with empty arrays, but keeps what is waiting. */
  #empty() {
    const { grid, shaping } = this;
    this.#emptiedAt = grid.now;
    const queues = [...this.#queues.values()].filter((queue) => !queue.isEmpty);
    const waiting = queues.map((queue) => queue.cells.map((id) => ({ position: this.#getPosition(id), queuedFor: grid.queuedFor[id] })));
    const touched = this.#touched.map((value, index) => (index % 2 === 0 ? this.#getPosition(value) : value));
    const checks = this.#checks.map((id) => this.#getPosition(id));
    const raised = shaping.takeRaised();
    grid.clear();
    this.#queueOfSection = [];
    this.#queues = new Map(queues.map((queue) => [`${queue.chunkX},${queue.chunkZ}`, queue]));
    queues.forEach((queue, index) => {
      queue.renumber(
        waiting[index].map(({ position, queuedFor }) => {
          const id = grid.find(...position);
          grid.isOutdated[id] = 1;
          grid.queuedFor[id] = queuedFor;
          return id;
        }),
      );
    });
    this.#checks = checks.map((position) => grid.find(...position));
    for (const id of this.#checks) grid.isOutdated[id] = 1;
    this.#touched = touched.map((value, index) => (index % 2 === 0 ? grid.find(...value) : value));
    shaping.restoreRaised(raised);
  }

  get #isWaiting() {
    return this.#checks.length > 0 || [...this.#queues.values()].some((queue) => !queue.isEmpty);
  }

  #tidyUp() {
    const { grid } = this;
    const pause = grid.now - this.#lastWork;
    // After a pause, somebody may have built something before letting the fluid flow
    const isNewStart = this.#touched.length > 0 && pause > this.#delay;
    const isIdle = pause > IDLE_TICKS && !this.#isWaiting;
    const isTooLarge = grid.sectionCount > MOST_SECTIONS && grid.now - this.#emptiedAt > IDLE_TICKS;
    if (grid.sectionCount > 0 && (isNewStart || isIdle || isTooLarge) && !this.shaping.hasWork) {
      this.#empty();
    } else if (grid.now % TRUSTED_TICKS === 0) {
      grid.forgetOldTerrain(TRUSTED_TICKS);
    }
  }

  run(deadline) {
    const { grid, shaping } = this;
    grid.now = system.currentTick;
    if (!this.#isWaveRunning) {
      this.#tidyUp();
      this.#isWaveRunning = this.#startWave();
      if (!this.#isWaveRunning) return;
    }
    if (!this.#runWave(deadline)) return;
    if (!shaping.plan(deadline)) return;
    const writes = shaping.write();
    statistics.writes += writes;
    // The slow check of still fluid does not count, or the arrays would never be emptied
    if (writes > 0) this.#lastWork = grid.now;
    this.#isWaveRunning = false;
    this.#reactToContacts();
  }
}

/** By dimension and fluid. The game always hands out the same object for a dimension, and reading its name is slow. */
const flows = new Map();
const getAllFlows = () => [...flows.values()].flatMap((byFluid) => [...byFluid.values()]);

function getFlow(dimension, fluidId) {
  let byFluid = flows.get(dimension);
  if (!byFluid) flows.set(dimension, (byFluid = new Map()));
  let flow = byFluid.get(fluidId);
  if (!flow) byFluid.set(fluidId, (flow = new Flow(dimension, fluids.get(fluidId))));
  return flow;
}

/** What a source shows between the blocks around it, before it is there. */
export function findSourcePermutation(dimension, fluidId, { x, y, z }) {
  const { grid } = getFlow(dimension, fluidId);
  const id = grid.find(x, y, z);
  grid.steps[id] = grid.get(grid.above(id)) >= SOURCE ? FALLING_STEPS : SOURCE_STEPS;
  const placement = findCellPlacement(grid, id, SOURCE);
  grid.forgetSteps(id);
  return getPermutation(fluidId, placement);
}

/** Checks the level and the shape of a cell. */
const checkCell = (dimension, fluidId, { x, y, z }) => getFlow(dimension, fluidId).check(x, y, z);
export const checkNowAndThen = (dimension, fluidId, { x, y, z }) => getFlow(dimension, fluidId).checkNowAndThen(x, y, z);

/** The fluid itself was placed or taken away. */
export function reportChange(dimension, fluidId, { x, y, z }, isPlaced) {
  const flow = getFlow(dimension, fluidId);
  const id = flow.grid.find(x, y, z);
  if (!flow.isJustWritten(id) || flow.grid.fluid[id] >= 0 !== isPlaced) flow.report(id);
}

export function reportNeighborChanges(event, fluidId) {
  const { x, y, z } = event.block.location;
  getFlow(event.dimension, fluidId).reportNeighbors(x, y, z, event.getChanges());
}

/** Fluid next to a change hears about it, but what is a little further away is only remembered. */
export function forgetBlock(dimension, { x, y, z }) {
  for (const { grid } of flows.get(dimension)?.values() ?? []) {
    if (grid.sectionCount > 0) grid.forget(grid.find(x, y, z));
  }
}

system.runInterval(() => {
  const start = Date.now();
  for (const flow of getAllFlows()) flow.run(start + TIME_LIMIT_MS);
  const elapsed = Date.now() - start;
  statistics.ticks++;
  statistics.milliseconds += elapsed;
  statistics.longest = Math.max(statistics.longest, elapsed);
});

// What is still flowing when the world is closed goes on after it has been opened again
const UNFINISHED = "shear:unfinished";
/** Dynamic properties hold up to 32767 bytes. */
const POSITIONS_PER_PROPERTY = 300;

system.beforeEvents.shutdown.subscribe(() => {
  const unfinished = getAllFlows().flatMap((flow) => flow.getUnfinished().map((position) => [flow.grid.type, flow.grid.dimension.id, ...position]));
  for (let part = 0; part * POSITIONS_PER_PROPERTY < unfinished.length; part++) {
    const start = part * POSITIONS_PER_PROPERTY;
    world.setDynamicProperty(`${UNFINISHED}${part}`, JSON.stringify(unfinished.slice(start, start + POSITIONS_PER_PROPERTY)));
  }
});

world.afterEvents.worldLoad.subscribe(() => {
  for (const name of world.getDynamicPropertyIds().filter((id) => id.startsWith(UNFINISHED))) {
    for (const [fluidId, dimension, x, y, z] of JSON.parse(world.getDynamicProperty(name))) {
      // The pack may have had other fluids then
      if (fluids.has(fluidId)) checkCell(world.getDimension(dimension), fluidId, { x, y, z });
    }
    world.setDynamicProperty(name, undefined);
  }
});
