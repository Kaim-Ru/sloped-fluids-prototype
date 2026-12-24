// The sounds and particles that fluids give off by themselves. In every tick, vanilla looks at 667
// random blocks within 16 blocks of a player and at as many within 32, and an effect has a chance
// of one in some number at each. Reading so many blocks would be slow here. Only those are read
// that could have an effect, which comes to the same.
import { system, world } from "@minecraft/server";
import { playSound } from "./effects.js";
import { fluids } from "./fluids.js";
import { getBlock } from "./inside.js";
import { readLevel } from "./surface.js";

const LOOKS_PER_TICK = 667;
const REACHES = [16, 32];
/** Levels of cells that flow to the side. Below are sources and above those that fall. */
const [FIRST_FLOWING, LAST_FLOWING] = [1, 7];

const PLACES = {
  surface: (block) => block.above()?.isAir ?? false,
  flowing: (block) => {
    const level = readLevel(block.permutation);
    return level >= FIRST_FLOWING && level <= LAST_FLOWING;
  },
  anywhere: () => true,
};

const effects = [...fluids.values()].flatMap((fluid) => fluid.effects.surroundings ?? []);
/** The best chance that any effect has. Others are left out more often after a look. */
const LEAST_ODDS = Math.min(...effects.map(({ oneIn }) => oneIn));

/** Close blocks are more likely than those far away. */
const pickOffset = (reach) => Math.floor(Math.random() * reach) - Math.floor(Math.random() * reach);

function play(player, effect, block) {
  const { x, y, z } = block.location;
  const location = { x: x + Math.random(), y: y + 1, z: z + Math.random() };
  if (effect.sound) playSound(player, effect, location);
  for (const particle of effect.particles) player.spawnParticle(particle, location);
}

function lookAround(player, reach) {
  const { x, y, z } = player.location;
  const block = getBlock(player.dimension, { x: x + pickOffset(reach), y: y + pickOffset(reach), z: z + pickOffset(reach) });
  for (const effect of fluids.get(block?.typeId)?.effects.surroundings ?? []) {
    if (Math.random() * effect.oneIn < LEAST_ODDS && PLACES[effect.at](block)) play(player, effect, block);
  }
}

/** Whole looks, so that it is right on average. */
const pickLooks = () => Math.floor(LOOKS_PER_TICK / LEAST_ODDS + Math.random());

if (effects.length > 0) {
  system.runInterval(() => {
    for (const player of world.getAllPlayers()) {
      for (const reach of REACHES) {
        for (let looks = pickLooks(); looks > 0; looks--) lookAround(player, reach);
      }
    }
  });
}
