// Written by tools/generate.mjs from the files in fluids/
export const FLUID_SETTINGS = [
  {
    "id": "shear:end_portal",
    "bucket": "shear:end_portal_bucket",
    "ticks": 15,
    "range": 4,
    "isRenewable": false,
    "push": 0.4,
    "extinguishesFire": false,
    "reactions": [
      {
        "touching": [
          "minecraft:water",
          "minecraft:flowing_water",
          "shear:fluid"
        ],
        "at": [
          "beside",
          "above",
          "below"
        ],
        "otherBecomes": "minecraft:packed_ice",
        "sound": "random.glass"
      },
      {
        "touching": [
          "minecraft:lava",
          "minecraft:flowing_lava",
          "shear:magma"
        ],
        "at": [
          "beside",
          "above",
          "below"
        ],
        "otherBecomes": "minecraft:obsidian",
        "sound": "random.fizz"
      },
      {
        "touching": [
          "minecraft:grass_block",
          "minecraft:sand"
        ],
        "at": [
          "beside",
          "below"
        ],
        "otherBecomes": "minecraft:end_stone"
      }
    ],
    "effects": {
      "enter": {
        "sound": "block.end_portal_frame.fill",
        "volume": [
          0.7,
          0.7
        ],
        "pitch": [
          0.5,
          0.7
        ],
        "particles": [
          "shear:end_portal_splash",
          "shear:end_portal_wisp"
        ]
      },
      "move": {
        "sound": "random.swim",
        "volumePerSpeed": 0.35,
        "blocks": 1.67,
        "volume": [
          1,
          1
        ],
        "pitch": [
          0.3,
          0.5
        ],
        "particles": []
      },
      "submerge": {
        "sound": "ambient.underwater.enter",
        "volume": [
          1,
          1
        ],
        "pitch": [
          1,
          1
        ],
        "particles": []
      },
      "emerge": {
        "sound": "ambient.underwater.exit",
        "volume": [
          1,
          1
        ],
        "pitch": [
          1,
          1
        ],
        "particles": []
      },
      "insideAtTimes": {
        "sound": "respawn_anchor.ambient",
        "volume": [
          0.5,
          0.5
        ],
        "pitch": [
          0.4,
          0.6
        ],
        "ticks": 200,
        "particles": []
      },
      "surroundings": [
        {
          "at": "surface",
          "oneIn": 60,
          "particles": [
            "shear:end_portal_wisp"
          ]
        }
      ],
      "leave": {
        "sound": "block.end_portal_frame.fill",
        "volume": [
          0.5,
          0.5
        ],
        "pitch": [
          0.8,
          1
        ],
        "particles": [
          "shear:end_portal_splash"
        ]
      }
    }
  },
  {
    "id": "shear:magma",
    "bucket": "shear:magma_bucket",
    "ticks": 10,
    "range": 3,
    "isRenewable": false,
    "push": 0.5,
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
    ],
    "effects": {
      "surroundings": [
        {
          "at": "surface",
          "oneIn": 100,
          "sound": "liquid.lavapop",
          "volume": [
            0.4,
            0.6
          ],
          "pitch": [
            0.9,
            1.05
          ],
          "particles": [
            "minecraft:lava_particle"
          ]
        },
        {
          "at": "surface",
          "oneIn": 200,
          "sound": "liquid.lava",
          "volume": [
            0.4,
            0.6
          ],
          "pitch": [
            0.9,
            1.05
          ],
          "particles": []
        }
      ],
      "enter": {
        "sound": "bucket.empty_lava",
        "volume": [
          1,
          1
        ],
        "pitch": [
          0.7,
          0.9
        ],
        "particles": [
          "shear:magma_splash"
        ]
      },
      "leave": {
        "sound": "bucket.fill_lava",
        "volume": [
          0.6,
          0.6
        ],
        "pitch": [
          0.7,
          0.9
        ],
        "particles": [
          "shear:magma_splash"
        ]
      },
      "move": {
        "sound": "random.swim",
        "blocks": 1.67,
        "volume": [
          0.4,
          0.4
        ],
        "pitch": [
          0.4,
          0.7
        ],
        "particles": []
      },
      "insideAtTimes": {
        "sound": "liquid.lava",
        "volume": [
          0.6,
          0.6
        ],
        "pitch": [
          0.5,
          0.7
        ],
        "ticks": 80,
        "particles": []
      }
    }
  },
  {
    "id": "shear:nether_portal",
    "bucket": "shear:nether_portal_bucket",
    "ticks": 8,
    "range": 5,
    "isRenewable": false,
    "push": 0.7,
    "extinguishesFire": false,
    "reactions": [
      {
        "touching": [
          "minecraft:water",
          "minecraft:flowing_water",
          "shear:fluid"
        ],
        "at": [
          "beside",
          "above",
          "below"
        ],
        "otherBecomes": "minecraft:crying_obsidian",
        "sound": "random.fizz"
      },
      {
        "touching": [
          "minecraft:lava",
          "minecraft:flowing_lava",
          "shear:magma"
        ],
        "at": [
          "beside",
          "above",
          "below"
        ],
        "otherBecomes": "minecraft:magma",
        "sound": "random.fizz"
      },
      {
        "touching": "shear:end_portal",
        "at": [
          "beside",
          "above",
          "below"
        ],
        "otherBecomes": "minecraft:purpur_block",
        "sound": "mob.endermen.portal"
      },
      {
        "touching": "minecraft:grass_block",
        "at": [
          "beside",
          "below"
        ],
        "otherBecomes": "minecraft:netherrack"
      },
      {
        "touching": "minecraft:sand",
        "at": [
          "beside",
          "below"
        ],
        "otherBecomes": "minecraft:soul_sand"
      }
    ],
    "effects": {
      "enter": {
        "sound": "mob.endermen.portal",
        "volume": [
          0.4,
          0.4
        ],
        "pitch": [
          0.5,
          0.7
        ],
        "particles": [
          "shear:nether_portal_splash",
          "shear:nether_portal_wisp"
        ]
      },
      "move": {
        "sound": "random.swim",
        "volumePerSpeed": 0.35,
        "blocks": 1.67,
        "volume": [
          1,
          1
        ],
        "pitch": [
          0.4,
          0.7
        ],
        "particles": []
      },
      "submerge": {
        "sound": "ambient.underwater.enter",
        "volume": [
          1,
          1
        ],
        "pitch": [
          1,
          1
        ],
        "particles": []
      },
      "emerge": {
        "sound": "ambient.underwater.exit",
        "volume": [
          1,
          1
        ],
        "pitch": [
          1,
          1
        ],
        "particles": []
      },
      "insideAtTimes": {
        "sound": "portal.portal",
        "volume": [
          0.4,
          0.4
        ],
        "pitch": [
          0.6,
          0.9
        ],
        "ticks": 160,
        "particles": []
      },
      "surroundings": [
        {
          "at": "surface",
          "oneIn": 600,
          "sound": "portal.portal",
          "volume": [
            0.3,
            0.3
          ],
          "pitch": [
            0.8,
            1.2
          ],
          "particles": []
        },
        {
          "at": "surface",
          "oneIn": 20,
          "particles": [
            "shear:nether_portal_wisp"
          ]
        }
      ],
      "leave": {
        "sound": "mob.endermen.portal",
        "volume": [
          0.3,
          0.3
        ],
        "pitch": [
          0.8,
          1
        ],
        "particles": [
          "shear:nether_portal_splash"
        ]
      }
    }
  },
  {
    "id": "shear:fluid",
    "bucket": "shear:fluid_bucket",
    "ticks": 5,
    "range": 7,
    "isRenewable": true,
    "push": 1,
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
    ],
    "effects": {
      "enter": {
        "sound": "random.splash",
        "volumePerSpeed": 0.2,
        "volume": [
          1,
          1
        ],
        "pitch": [
          0.6,
          1.4
        ],
        "particles": [
          "shear:fluid_splash",
          "shear:fluid_bubble"
        ]
      },
      "move": {
        "sound": "random.swim",
        "volumePerSpeed": 0.35,
        "blocks": 1.67,
        "volume": [
          1,
          1
        ],
        "pitch": [
          0.6,
          1.4
        ],
        "particles": []
      },
      "submerge": {
        "sound": "ambient.underwater.enter",
        "volume": [
          1,
          1
        ],
        "pitch": [
          1,
          1
        ],
        "particles": []
      },
      "emerge": {
        "sound": "ambient.underwater.exit",
        "volume": [
          1,
          1
        ],
        "pitch": [
          1,
          1
        ],
        "particles": []
      },
      "inside": {
        "sound": "ambient.underwater.loop",
        "volume": [
          1,
          1
        ],
        "pitch": [
          1,
          1
        ],
        "ticks": 360,
        "particles": []
      },
      "insideAtTimes": {
        "sound": "ambient.underwater.additions",
        "volume": [
          1,
          1
        ],
        "pitch": [
          1,
          1
        ],
        "ticks": 100,
        "particles": []
      },
      "surroundings": [
        {
          "at": "flowing",
          "oneIn": 64,
          "sound": "liquid.water",
          "volume": [
            0.75,
            1
          ],
          "pitch": [
            0.5,
            1.5
          ],
          "particles": []
        }
      ]
    }
  }
];
