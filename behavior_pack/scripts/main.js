import { system, world } from "@minecraft/server";
import "./clear-sample.js";
import "./demo.js";
import { checkCell, forgetBlock, reportChange } from "./engine.js";
import { FLUID } from "./surface.js";

const OFFSETS = { Up: [0, 1, 0], Down: [0, -1, 0], North: [0, 0, -1], South: [0, 0, 1], East: [1, 0, 0], West: [-1, 0, 0] };

system.beforeEvents.startup.subscribe(({ blockComponentRegistry }) => {
  blockComponentRegistry.registerCustomComponent("shear:flow", {
    onPlace({ block, dimension, previousBlock }) {
      if (previousBlock.type.id !== FLUID) {
        reportChange(dimension, block.location, block.permutation);
      }
    },
    onBreak({ block, dimension }) {
      reportChange(dimension, block.location, block.permutation);
    },
    onNeighborChanged(event) {
      const { x, y, z } = event.block.location;
      for (const { direction, blockPermutation } of event.getChanges()) {
        const [dx, dy, dz] = OFFSETS[direction];
        reportChange(event.dimension, { x: x + dx, y: y + dy, z: z + dz }, blockPermutation);
      }
    },
    onTick({ block, dimension }) {
      checkCell(dimension, block.location);
    },
  });
});

for (const signal of [world.afterEvents.playerBreakBlock, world.afterEvents.playerPlaceBlock, world.afterEvents.blockExplode]) {
  signal.subscribe(({ block, dimension }) => forgetBlock(dimension, block.location));
}
