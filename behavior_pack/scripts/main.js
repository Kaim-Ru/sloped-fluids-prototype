import { system, world } from "@minecraft/server";
import "./clear-sample.js";
import "./demo.js";
import "./race.js";
import "./drift.js";
import "./swim.js";
import "./swim-test.js";
import { checkNowAndThen, forgetBlock, reportChange, reportNeighborChanges } from "./engine.js";

system.beforeEvents.startup.subscribe(({ blockComponentRegistry }) => {
  blockComponentRegistry.registerCustomComponent("shear:flow", {
    onPlace({ block, dimension }) {
      reportChange(dimension, block.location, true);
    },
    onBreak({ block, dimension }) {
      reportChange(dimension, block.location, false);
    },
    onNeighborChanged(event) {
      reportNeighborChanges(event);
    },
    // Only for what nobody reported. "minecraft:tick" would be more regular, but it makes
    // every change of a block three times as slow
    onRandomTick({ block, dimension }) {
      checkNowAndThen(dimension, block.location);
    },
  });
});

for (const signal of [world.afterEvents.playerBreakBlock, world.afterEvents.playerPlaceBlock, world.afterEvents.blockExplode]) {
  signal.subscribe(({ block, dimension }) => forgetBlock(dimension, block.location));
}
