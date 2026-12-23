// Decides when cells are updated. Only cells near a change are, so still fluid costs
// nothing apart from a slow check that picks up what a restart interrupted or nobody reported.
import { system } from "@minecraft/server";
import { Cells, isFluid, toKey } from "./cells.js";
import { updateCell } from "./flow.js";

/** Vanilla water moves on every 5 ticks. */
const FLOW_DELAY = 5;
/** Working out a wave stops here and goes on in the next tick. Writing it is not divided. */
const TIME_LIMIT_MS = 4;
const NEIGHBORS = [[0, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, -1], [1, 0, 0], [0, 0, 1], [-1, 0, 0]];

/**
 * Per dimension: due tick of each waiting cell, cells by due tick, changes made by others,
 * and what is left of the wave that is being worked out.
 */
const queues = new Map();
export const statistics = { ticks: 0, updates: 0, writes: 0, milliseconds: 0, longest: 0 };

function getQueue(dimension) {
  let queue = queues.get(dimension.id);
  if (!queue) {
    queue = { dimension, due: new Map(), byTick: new Map(), touched: new Map(), wave: [], isWaveRunning: false, cells: new Cells(dimension) };
    queues.set(dimension.id, queue);
  }
  return queue;
}

function schedule(queue, x, y, z, delay) {
  const key = toKey(x, y, z);
  const tick = system.currentTick + Math.max(delay, 1);
  const waiting = queue.due.get(key);
  if (waiting !== undefined && waiting <= tick) return;
  queue.due.set(key, tick);
  const cells = queue.byTick.get(tick);
  if (cells) {
    cells.push([x, y, z]);
  } else {
    queue.byTick.set(tick, [[x, y, z]]);
  }
}

/** Checks the level and the shape of a cell. */
export function checkCell(dimension, { x, y, z }) {
  const queue = getQueue(dimension);
  queue.cells.reshape(x, y, z);
  schedule(queue, x, y, z, 1);
}

/** The surface around a change that did not come from here has to follow at once. */
export function reportChange(dimension, { x, y, z }, permutation) {
  const { cells, touched } = getQueue(dimension);
  if (!cells.isOwnChange(x, y, z, permutation)) {
    cells.forget(x, y, z);
    touched.set(toKey(x, y, z), [x, y, z]);
  }
}

/** Fluid next to a change hears about it, but what is a little further away is only remembered. */
export function forgetBlock(dimension, { x, y, z }) {
  queues.get(dimension.id)?.cells.forget(x, y, z);
}

/** Takes over what is due. The next wave only starts once this one can be seen. */
function startWave(queue, now) {
  for (const [tick, cells] of queue.byTick) {
    if (tick <= now) {
      queue.byTick.delete(tick);
      queue.wave.push(...cells);
    }
  }
  const { cells, touched } = queue;
  for (const [x, y, z] of touched.values()) {
    cells.reshapeAround(x, y, z, true);
    scheduleNeighbors(queue, x, y, z);
  }
  const hasWork = queue.wave.length > 0 || touched.size > 0;
  touched.clear();
  return hasWork;
}

function scheduleNeighbors(queue, x, y, z) {
  for (const [dx, dy, dz] of NEIGHBORS) {
    if (isFluid(queue.cells.get(x + dx, y + dy, z + dz))) {
      schedule(queue, x + dx, y + dy, z + dz, FLOW_DELAY);
    }
  }
}

function runQueue(queue, deadline) {
  const now = system.currentTick;
  const { cells, wave } = queue;
  cells.forgetOldCells();
  queue.isWaveRunning ||= startWave(queue, now);
  if (!queue.isWaveRunning) return;

  const change = (x, y, z, level) => {
    cells.set(x, y, z, level);
    scheduleNeighbors(queue, x, y, z);
  };
  let done = 0;
  while (done < wave.length && Date.now() < deadline) {
    const [x, y, z] = wave[done];
    done++;
    const key = toKey(x, y, z);
    // An earlier request may have replaced this one
    if (queue.due.get(key) <= now) {
      queue.due.delete(key);
      updateCell(cells, x, y, z, change);
    }
  }
  wave.splice(0, done);
  statistics.updates += done;
  if (wave.length === 0 && cells.planSurface(deadline)) {
    statistics.writes += cells.write();
    queue.isWaveRunning = false;
  }
}

system.runInterval(() => {
  const start = Date.now();
  for (const queue of queues.values()) {
    runQueue(queue, start + TIME_LIMIT_MS);
  }
  const elapsed = Date.now() - start;
  statistics.ticks++;
  statistics.milliseconds += elapsed;
  statistics.longest = Math.max(statistics.longest, elapsed);
});
