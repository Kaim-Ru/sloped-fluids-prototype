// All fluids by the type of their block. They are described in fluids/, from where
// tools/generate.mjs writes the settings.
import { FLUID_SETTINGS } from "./fluid-settings.js";

/**
 * `ticks`: how long it takes to flow on by a block. `range`: how far it flows from a source.
 * `isRenewable`: whether two sources make a third one. `push`: the current, compared to water.
 * `hasVeil`: whether `veil.js` colours the view inside, on top of the fog.
 */
export const fluids = new Map(FLUID_SETTINGS.map((fluid) => [fluid.id, fluid]));
