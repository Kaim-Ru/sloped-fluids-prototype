// What colours the view of someone in a fluid: a box around the camera, drawn over
// everything. The fog of the game starts with the colour of the sky and comes
// in slowly, while the box is there at once.
//
// The box is the model of an entity that `scripts/veil.js` keeps near the head of a player. That
// lags behind, so the model moves the rest of the way to the camera by itself, in every frame.
const PIXELS = 16;
/** Half of the box, in blocks. Room for the camera while the entity is on its way. */
const REACH = 2;
/** The picture has a column for each strength. The box shows one of them at a time. */
const COLUMNS = 64;
const VISIBLE = "shear:visible";
/** How high the surface above the player is, in the world. */
const SURFACE = "shear:surface";
/** Not a whole number, or the game would not take it for a property of the type "float". */
const HIGHEST = 2000.5;

export const toVeilId = (id) => `${id}_veil`;
const GEOMETRY_ID = "geometry.shear.veil";
const FOLLOW_ID = "animation.shear.veil.follow";
const MOTES_ID = "controller.animation.shear.veil_motes";
const CONTROLLER_ID = "controller.render.shear_veil";

const makeEntity = ({ id }) => ({
  format_version: "1.21.0",
  "minecraft:entity": {
    description: {
      identifier: toVeilId(id),
      is_spawnable: false,
      is_summonable: true,
      // Only the player it belongs to gets to see it
      properties: {
        [VISIBLE]: { type: "bool", default: false, client_sync: true },
        [SURFACE]: { type: "float", range: [-HIGHEST, HIGHEST], default: -HIGHEST, client_sync: true },
      },
    },
    components: {
      "minecraft:type_family": { family: ["inanimate", "shear_veil"] },
      "minecraft:transient": {},
      "minecraft:collision_box": { width: 0, height: 0 },
      "minecraft:physics": { has_gravity: false, has_collision: false },
      "minecraft:pushable": {
        is_pushable: false,
        is_pushable_by_piston: false,
      },
      "minecraft:damage_sensor": {
        triggers: [{ cause: "all", deals_damage: "no" }],
      },
    },
  },
});

const CAMERA_HEIGHT = "query.position(1) - query.distance_from_camera * math.sin(query.rotation_to_camera(0))";
const IS_INSIDE = "variable.is_inside";
/** From 0 to 1, how far the box is on the way from its first strength to the last. */
const getProgress = ({ seconds }) =>
  seconds > 0 ? `math.min((query.life_time - variable.entered_at) / ${seconds}, 1.0)` : "1.0";

/** Whether the camera is below the surface, and since when. */
const makeCameraCheck = (veil) => [
  `${IS_INSIDE} = query.property('${VISIBLE}') && (${CAMERA_HEIGHT} < query.property('${SURFACE}'));`,
  `variable.entered_at = ${IS_INSIDE} ? variable.entered_at : query.life_time;`,
  `variable.progress = ${getProgress(veil)};`,
];

const makeClientEntity = ({ id, key, veil, effects }) => ({
  format_version: "1.10.0",
  "minecraft:client_entity": {
    description: {
      identifier: toVeilId(id),
      materials: { default: "shear_veil" },
      textures: { default: `textures/entity/fluids/${key}_veil` },
      geometry: { default: GEOMETRY_ID },
      animations: { follow: FOLLOW_ID, ...(effects.motes && { motes: MOTES_ID }) },
      ...(effects.motes && { particle_effects: { motes: `${id}_motes` } }),
      scripts: {
        initialize: [`${IS_INSIDE} = 0.0;`, "variable.entered_at = 0.0;"],
        pre_animation: makeCameraCheck(veil),
        animate: ["follow", ...(effects.motes ? ["motes"] : [])],
      },
      render_controllers: [{ [CONTROLLER_ID]: IS_INSIDE }],
    },
  },
});

const half = REACH * PIXELS;
const firstColumn = { uv: [0.25, 0.25], uv_size: [0.5, 0.5] };
const box = {
  origin: [-half, -half, -half],
  size: [2 * half, 2 * half, 2 * half],
  uv: Object.fromEntries(
    ["north", "south", "east", "west", "up", "down"].map((side) => [
      side,
      firstColumn,
    ]),
  ),
};
const GEOMETRY = {
  format_version: "1.16.0",
  "minecraft:geometry": [
    {
      // It is drawn while the entity is in sight, and that can be far away
      description: {
        identifier: GEOMETRY_ID,
        texture_width: COLUMNS,
        texture_height: COLUMNS,
        visible_bounds_width: 64,
        visible_bounds_height: 64,
        visible_bounds_offset: [0, 0, 0],
      },
      bones: [{ name: "veil", pivot: [0, 0, 0], cubes: [box] }],
    },
  ],
};

/** From the first strength on the left to the last on the right. */
export const makeVeilPainter =
  ([red, green, blue], { from, to }) =>
  (x) => {
    const strength = from + ((to - from) * x) / (COLUMNS - 1);
    return [red, green, blue, Math.round(255 * strength)];
  };
export const VEIL_PICTURE_SIZE = COLUMNS;

/** The files of one fluid. */
export const makeVeil = (fluid) => ({
  [`behavior_pack/entities/fluids/${fluid.key}_veil.json`]: makeEntity(fluid),
  [`resource_pack/entity/fluids/${fluid.key}_veil.json`]:
    makeClientEntity(fluid),
});

/** The way to the camera, from its direction and distance. North of the model is south in the world. */
const ACROSS = "math.cos(query.rotation_to_camera(0))";
const FOLLOW = [
  `-${PIXELS} * query.distance_from_camera * ${ACROSS} * math.sin(query.rotation_to_camera(1))`,
  `-${PIXELS} * query.distance_from_camera * math.sin(query.rotation_to_camera(0))`,
  `-${PIXELS} * query.distance_from_camera * ${ACROSS} * math.cos(query.rotation_to_camera(1))`,
];

const COLUMN = `math.round(variable.progress * ${COLUMNS - 1}) / ${COLUMNS}`;

/** The files that all fluids share. */
export const SHARED_VEIL = {
  "resource_pack/models/entity/fluids/veil.geo.json": GEOMETRY,
  "resource_pack/animations/fluids/veil.json": {
    format_version: "1.8.0",
    animations: {
      [FOLLOW_ID]: { loop: true, bones: { veil: { position: FOLLOW } } },
    },
  },
  // The motes that drift in the fluid, only for the player that the entity belongs to
  "resource_pack/animation_controllers/fluids/veil.json": {
    format_version: "1.10.0",
    animation_controllers: {
      [MOTES_ID]: {
        initial_state: "hidden",
        states: {
          hidden: { transitions: [{ drifting: IS_INSIDE }] },
          drifting: { particle_effects: [{ effect: "motes" }], transitions: [{ hidden: `!${IS_INSIDE}` }] },
        },
      },
    },
  },
  "resource_pack/render_controllers/fluids/veil.json": {
    format_version: "1.8.0",
    render_controllers: {
      [CONTROLLER_ID]: {
        geometry: "Geometry.default",
        materials: [{ "*": "Material.default" }],
        textures: ["Texture.default"],
        uv_anim: { offset: [COLUMN, 0], scale: [1, 1] },
        ignore_lighting: true,
      },
    },
  },
  "resource_pack/materials/entity.material": {
    materials: {
      version: "1.0.0",
      "shear_veil:entity": {
        // Or things that are nearer than the box would keep their colour
        depthFunc: "Always",
        "+states": ["Blending", "DisableCulling", "DisableDepthWrite"],
        "+defines": ["USE_UV_ANIM"],
        // Shades each side by the way it faces, and the edges of the box would stand out
        "-defines": ["FANCY"],
      },
    },
  },
};
