// Fills and empties buckets with the fluids. How many buckets are used and what is left in
// creative follows vanilla, as measured on a server (1.26.70).
//
// Emptying is left to the game: the item places the block. Filling is not, as nobody can aim at
// the fluid. So this looks for a source on the line of sight.
import { EntityComponentTypes, GameMode, ItemStack, Player, system, world } from "@minecraft/server";
import { fluids } from "./fluids.js";
import { SOURCE } from "./grid.js";
import { findFluid, getBlock } from "./inside.js";
import { readLevel } from "./surface.js";

const EMPTY_BUCKET = "minecraft:bucket";
const fluidBuckets = new Set([...fluids.values()].map(({ bucket }) => bucket));
const REACH = 5;
/** How closely the line of sight is looked at, in blocks. */
const SIGHT_STEP = 0.1;
/** One click can count as clicking a block and then as using the item. */
const CLICK_TICKS = 4;
const FILLING_MODES = [GameMode.Survival, GameMode.Creative];

/** When each player last used a bucket, by their id. */
const usedAt = new Map();
const wasJustUsed = (player) => system.currentTick - usedAt.get(player.id) < CLICK_TICKS;

const isSource = (block) => fluids.has(block?.typeId) && readLevel(block.permutation) === SOURCE;

function getSightDistance(player, eye) {
  const hit = player.getBlockFromViewDirection({ maxDistance: REACH, includeLiquidBlocks: true });
  if (!hit) return REACH;
  const { block, faceLocation } = hit;
  return Math.hypot(block.x + faceLocation.x - eye.x, block.y + faceLocation.y - eye.y, block.z + faceLocation.z - eye.z);
}

/** The nearest source in sight. Like water, fluid that flows is looked through. */
function findSourceInSight(player) {
  const eye = player.getHeadLocation();
  const view = player.getViewDirection();
  const end = getSightDistance(player, eye);
  for (let distance = 0; distance < end; distance += SIGHT_STEP) {
    const point = { x: eye.x + view.x * distance, y: eye.y + view.y * distance, z: eye.z + view.z * distance };
    if (!findFluid(player.dimension, point)) continue;
    const block = getBlock(player.dimension, point);
    if (isSource(block)) return block;
  }
  return undefined;
}

function giveFilledBucket(player, bucket) {
  const { container } = player.getComponent(EntityComponentTypes.Inventory);
  const hand = container.getSlot(player.selectedSlotIndex);
  const filled = new ItemStack(bucket);
  if (hand.amount === 1) {
    hand.setItem(filled);
    return;
  }
  hand.amount--;
  const leftOver = container.addItem(filled);
  if (leftOver) player.dimension.spawnItem(leftOver, player.location);
}

function fillBucket(player, source) {
  if (!player.isValid || !isSource(source)) return;
  const { container } = player.getComponent(EntityComponentTypes.Inventory);
  if (container.getItem(player.selectedSlotIndex)?.typeId !== EMPTY_BUCKET) return;
  const { bucket } = fluids.get(source.typeId);
  source.setType("minecraft:air");
  player.dimension.playSound("bucket.fill_water", source.center());
  if (player.getGameMode() !== GameMode.Creative) giveFilledBucket(player, bucket);
}

function useEmptyBucket(event, player) {
  if (event.itemStack?.typeId !== EMPTY_BUCKET || !FILLING_MODES.includes(player.getGameMode())) return;
  if (wasJustUsed(player)) {
    event.cancel = true;
    return;
  }
  const source = findSourceInSight(player);
  if (!source) return;
  // Or the game would go on to what is behind the fluid
  event.cancel = true;
  usedAt.set(player.id, system.currentTick);
  system.run(() => fillBucket(player, source));
}

world.beforeEvents.playerInteractWithBlock.subscribe((event) => useEmptyBucket(event, event.player));
world.beforeEvents.itemUse.subscribe((event) => {
  if (event.source instanceof Player) useEmptyBucket(event, event.source);
});

// Placing the block takes the item away, except in creative
world.afterEvents.playerInteractWithBlock.subscribe(({ player, beforeItemStack, itemStack }) => {
  if (!fluidBuckets.has(beforeItemStack?.typeId) || itemStack) return;
  const { container } = player.getComponent(EntityComponentTypes.Inventory);
  container.setItem(player.selectedSlotIndex, new ItemStack(EMPTY_BUCKET));
  usedAt.set(player.id, system.currentTick);
});
world.afterEvents.playerPlaceBlock.subscribe(({ block, player }) => {
  if (fluids.has(block.typeId)) player.dimension.playSound("bucket.empty_water", block.center());
});
world.afterEvents.playerLeave.subscribe(({ playerId }) => usedAt.delete(playerId));
