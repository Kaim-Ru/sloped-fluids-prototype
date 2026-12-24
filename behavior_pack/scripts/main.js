import { system, world } from "@minecraft/server";
import "./clear-sample.js";
import "./demo.js";
import "./fluid-pools.js";
import "./race.js";
import "./ambience.js";
import "./bucket.js";
import "./drift.js";
import "./swim.js";
import "./swim-test.js";
import { checkNowAndThen, findSourcePermutation, forgetBlock, reportChange, reportNeighborChanges } from "./engine.js";

system.beforeEvents.startup.subscribe(({ blockComponentRegistry }) => {
  blockComponentRegistry.registerCustomComponent("shear:flow", {
    // Or the block would show its first look for a tick, which is higher than a source on its own
    beforeOnPlayerPlace(event, { params }) {
      event.permutationToPlace = findSourcePermutation(event.dimension, params.fluid, event.block.location);
    },
    onPlace({ block, dimension }, { params }) {
      reportChange(dimension, params.fluid, block.location, true);
    },
    onBreak({ block, dimension }, { params }) {
      reportChange(dimension, params.fluid, block.location, false);
    },
    onNeighborChanged(event, { params }) {
      reportNeighborChanges(event, params.fluid);
    },
    // Only for what nobody reported. "minecraft:tick" would be more regular, but it makes
    // every change of a block three times as slow
    onRandomTick({ block, dimension }, { params }) {
      checkNowAndThen(dimension, params.fluid, block.location);
    },
  });
});

for (const signal of [world.afterEvents.playerBreakBlock, world.afterEvents.playerPlaceBlock, world.afterEvents.blockExplode]) {
  signal.subscribe(({ block, dimension }) => forgetBlock(dimension, block.location));
}
