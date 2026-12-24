// What colours the view of someone in a fluid that nobody can see through: a box around the
// camera, drawn over everything. The fog of the game starts with the colour of the sky and comes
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

export const toVeilId = (id) => `${id}_veil`;
const GEOMETRY_ID = "geometry.shear.veil";
const FOLLOW_ID = "animation.shear.veil.follow";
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

/** From 0 to 1, how far the box is on the way from its first strength to the last. */
const getProgress = ({ seconds }) =>
  seconds > 0 ? `math.min(query.life_time / ${seconds}, 1.0)` : "1.0";

const makeClientEntity = ({ id, key, veil }) => ({
  format_version: "1.10.0",
  "minecraft:client_entity": {
    description: {
      identifier: toVeilId(id),
      materials: { default: "shear_veil" },
      textures: { default: `textures/entity/fluids/${key}_veil` },
      geometry: { default: GEOMETRY_ID },
      animations: { follow: FOLLOW_ID },
      scripts: {
        pre_animation: [`variable.progress = ${getProgress(veil)};`],
        animate: ["follow"],
      },
      render_controllers: [{ [CONTROLLER_ID]: `query.property('${VISIBLE}')` }],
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
