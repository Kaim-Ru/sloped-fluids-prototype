// What waits in one chunk, in the order of vanilla. It keeps its block ticks in a binary heap
// for each chunk. Ticks due at the same time come out in an order that follows from how the
// heap is built, and that order decides how fast a stream runs dry. So the steps here have to
// stay the same as those of `std::push_heap` and `std::pop_heap`.

class Heap {
  ticks = [];
  cells = [];

  push(tick, cell) {
    this.#rise(this.ticks.length, tick, cell);
  }

  #rise(start, tick, cell) {
    const { ticks, cells } = this;
    let index = start;
    while (index > 0) {
      const parent = (index - 1) >> 1;
      if (ticks[parent] <= tick) break;
      ticks[index] = ticks[parent];
      cells[index] = cells[parent];
      index = parent;
    }
    ticks[index] = tick;
    cells[index] = cell;
  }

  /** Takes the first cell away. The gap goes down to the end, and there the last one rises. */
  pop() {
    const { ticks, cells } = this;
    const first = cells[0];
    const tick = ticks.pop();
    const cell = cells.pop();
    const { length } = ticks;
    if (length === 0) return first;
    let index = 0;
    while (2 * index + 1 < length) {
      let child = 2 * index + 1;
      // Of two equal ones, the second goes up
      if (child + 1 < length && ticks[child + 1] <= ticks[child]) child++;
      ticks[index] = ticks[child];
      cells[index] = cells[child];
      index = child;
    }
    this.#rise(index, tick, cell);
    return first;
  }
}

/** Vanilla runs this many block ticks per chunk and tick. The others wait for the next one. */
const MOST_AT_ONCE = 100;

export class ChunkQueue {
  #heap = new Heap();

  constructor(chunkX, chunkZ) {
    this.chunkX = chunkX;
    this.chunkZ = chunkZ;
  }

  get isEmpty() {
    return this.#heap.ticks.length === 0;
  }

  /** The tick that the next cell is due. */
  get nextTick() {
    return this.#heap.ticks[0] ?? Infinity;
  }

  get cells() {
    return this.#heap.cells;
  }

  add(tick, cell) {
    this.#heap.push(tick, cell);
  }

  /** Vanilla moves what is due to a second heap, which changes the order once more. */
  takeDue(tick) {
    const due = new Heap();
    while (due.ticks.length < MOST_AT_ONCE && this.nextTick <= tick) {
      const cellTick = this.nextTick;
      due.push(cellTick, this.#heap.pop());
    }
    const cells = [];
    while (due.ticks.length > 0) cells.push(due.pop());
    return cells;
  }

  /** Gives every cell another number and keeps the order. */
  renumber(cells) {
    this.#heap.cells = cells;
  }
}

/**
 * Row by row, as vanilla does in a ticking area. Around a player it draws a new random order
 * every 20 ticks instead, so there water does not take the same time twice. Any order is as
 * close to that as another.
 */
export const compareChunks = (a, b) => a.chunkZ - b.chunkZ || a.chunkX - b.chunkX;
