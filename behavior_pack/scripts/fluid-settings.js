// Written by tools/generate.mjs from the files in fluids/
export const FLUID_SETTINGS = [
  {
    "id": "shear:magma",
    "bucket": "shear:magma_bucket",
    "ticks": 10,
    "range": 3,
    "isRenewable": false,
    "push": 0.5,
    "hasVeil": true,
    "extinguishesFire": false,
    "reactions": [
      {
        "touching": "shear:fluid",
        "at": [
          "beside",
          "above",
          "below"
        ],
        "otherBecomes": "minecraft:obsidian",
        "sound": "random.fizz"
      },
      {
        "touching": "minecraft:ice",
        "at": [
          "beside",
          "below"
        ],
        "fluidBecomes": "minecraft:stone"
      }
    ]
  },
  {
    "id": "shear:fluid",
    "bucket": "shear:fluid_bucket",
    "ticks": 5,
    "range": 7,
    "isRenewable": true,
    "push": 1,
    "hasVeil": false,
    "extinguishesFire": true,
    "reactions": [
      {
        "touching": [
          "minecraft:lava",
          "minecraft:flowing_lava"
        ],
        "states": {
          "liquid_depth": 0
        },
        "at": [
          "beside",
          "below"
        ],
        "otherBecomes": "minecraft:obsidian",
        "sound": "random.fizz"
      },
      {
        "touching": [
          "minecraft:lava",
          "minecraft:flowing_lava"
        ],
        "at": [
          "beside",
          "below"
        ],
        "otherBecomes": "minecraft:cobblestone",
        "sound": "random.fizz"
      },
      {
        "touching": [
          "minecraft:lava",
          "minecraft:flowing_lava"
        ],
        "at": [
          "above"
        ],
        "after": 25,
        "fluidBecomes": "minecraft:stone",
        "sound": "random.fizz"
      },
      {
        "touching": "minecraft:white_concrete_powder",
        "at": [
          "beside",
          "below"
        ],
        "otherBecomes": "minecraft:white_concrete"
      },
      {
        "touching": "minecraft:light_gray_concrete_powder",
        "at": [
          "beside",
          "below"
        ],
        "otherBecomes": "minecraft:light_gray_concrete"
      },
      {
        "touching": "minecraft:gray_concrete_powder",
        "at": [
          "beside",
          "below"
        ],
        "otherBecomes": "minecraft:gray_concrete"
      },
      {
        "touching": "minecraft:black_concrete_powder",
        "at": [
          "beside",
          "below"
        ],
        "otherBecomes": "minecraft:black_concrete"
      },
      {
        "touching": "minecraft:brown_concrete_powder",
        "at": [
          "beside",
          "below"
        ],
        "otherBecomes": "minecraft:brown_concrete"
      },
      {
        "touching": "minecraft:red_concrete_powder",
        "at": [
          "beside",
          "below"
        ],
        "otherBecomes": "minecraft:red_concrete"
      },
      {
        "touching": "minecraft:orange_concrete_powder",
        "at": [
          "beside",
          "below"
        ],
        "otherBecomes": "minecraft:orange_concrete"
      },
      {
        "touching": "minecraft:yellow_concrete_powder",
        "at": [
          "beside",
          "below"
        ],
        "otherBecomes": "minecraft:yellow_concrete"
      },
      {
        "touching": "minecraft:lime_concrete_powder",
        "at": [
          "beside",
          "below"
        ],
        "otherBecomes": "minecraft:lime_concrete"
      },
      {
        "touching": "minecraft:green_concrete_powder",
        "at": [
          "beside",
          "below"
        ],
        "otherBecomes": "minecraft:green_concrete"
      },
      {
        "touching": "minecraft:cyan_concrete_powder",
        "at": [
          "beside",
          "below"
        ],
        "otherBecomes": "minecraft:cyan_concrete"
      },
      {
        "touching": "minecraft:light_blue_concrete_powder",
        "at": [
          "beside",
          "below"
        ],
        "otherBecomes": "minecraft:light_blue_concrete"
      },
      {
        "touching": "minecraft:blue_concrete_powder",
        "at": [
          "beside",
          "below"
        ],
        "otherBecomes": "minecraft:blue_concrete"
      },
      {
        "touching": "minecraft:purple_concrete_powder",
        "at": [
          "beside",
          "below"
        ],
        "otherBecomes": "minecraft:purple_concrete"
      },
      {
        "touching": "minecraft:magenta_concrete_powder",
        "at": [
          "beside",
          "below"
        ],
        "otherBecomes": "minecraft:magenta_concrete"
      },
      {
        "touching": "minecraft:pink_concrete_powder",
        "at": [
          "beside",
          "below"
        ],
        "otherBecomes": "minecraft:pink_concrete"
      }
    ]
  }
];
