import {
  HEMO_MOD, MODES, damageActivity, damagePart, effect, feat, html, link, range, recovery, saveActivity, targetCreature,
  targetNone, uses, utilityActivity
} from "../lib/helpers.mjs";

const { ADD, CUSTOM } = MODES;

export const BRAND_DAMAGE = `${HEMO_MOD} * @scale.blood-hunter.brand-mult`;

export function brandedEffect(seed) {
  return effect(seed, {
    name: "Branded",
    img: "icons/magic/symbols/runes-star-pentagon-orange.webp",
    key: "branded",
    description: html(`
      This creature bears a blood hunter's Brand of Castigation. Each time it deals damage to the blood hunter or a
      creature the blood hunter can see within 5 feet of them, it takes psychic damage equal to the blood hunter's
      Hemocraft modifier (minimum 1), doubled from 13th level.
    `),
    stackable: "none",
    own: { type: "brand" }
  });
}

/** An activity the module rolls for the player, such as an ability check with advantage. */
const rollActivity = (seed, name, roll, activationCondition = "") => utilityActivity(seed, {
  name, activation: "special", activationCondition, target: targetNone(),
  extra: { flags: { "blood-hunter": { roll } } }
});

export default function featureDocs() {
  const docs = [];

  /* ---------- 1st level ---------- */

  docs.push(feat("hunters-bane", {
    name: "Hunter's Bane",
    img: "icons/skills/wounds/blood-drip-droplet-red.webp",
    requirements: "Blood Hunter 1",
    description: html(`
      At 1st level, you have survived the Hunter's Bane—a dangerous, long-guarded ritual that alters your life's
      blood, forever binding you to the darkness and honing your senses against it. You have advantage on Wisdom
      (Survival) checks to track fey, fiends, or undead, as well as on Intelligence checks to recall information about
      such creatures.

      The Hunter's Bane also empowers your body to control and shape hemocraft magic, using your own blood and life
      essence to fuel your abilities. Some of your features require your target to make a saving throw to resist the
      feature's effects. The saving throw DC is calculated as follows:

      <p><strong>Hemocraft save DC</strong> = 8 + your proficiency bonus + your Hemocraft modifier (your choice between
      Intelligence or Wisdom)</p>

      <p><em>Automation:</em> use <strong>Track Prey</strong> or <strong>Recall Lore</strong> to roll the check with
      advantage. <code>@hemocraft.dc</code>, <code>@hemocraft.mod</code> and <code>@hemocraft.die</code> are available in
      formulas.</p>
    `),
    activities: [
      rollActivity("hunters-bane:track", "Track Prey", "track", "Tracking fey, fiends or undead"),
      rollActivity("hunters-bane:lore", "Recall Lore", "lore", "Recalling information about fey, fiends or undead")
    ],
    effects: [
      effect("hunters-bane:automation", {
        name: "Hunter's Bane (Automation)",
        img: "icons/skills/wounds/blood-drip-droplet-red.webp",
        transfer: true,
        changes: [["flags.dnd5e.DamageBonusMacro", CUSTOM, "function.BloodHunter.damageBonus"]]
      })
    ]
  }));

  docs.push(feat("blood-maledict", {
    name: "Blood Maledict",
    img: "icons/magic/unholy/hand-marked-pink.webp",
    requirements: "Blood Hunter 1",
    usesMax: "@scale.blood-hunter.maledict-uses + @hemocraft.maledictBonus",
    recover: [recovery("sr")],
    description: html(`
      Also at 1st level, you gain the ability to channel—or sometimes sacrifice—a part of your vital essence to curse
      and manipulate creatures through hemocraft magic. You know one blood curse of your choice. You learn one
      additional blood curse of your choice at 6th, 10th, 14th, and 18th level. Each time you learn a new blood curse,
      you can also choose one of the blood curses you know and replace it with another blood curse.

      Each time you use your Blood Maledict feature, you choose which curse to invoke from the curses you know. While
      invoking a blood curse, but before it affects the target, you can choose to amplify the curse by taking necrotic
      damage equal to one roll of your hemocraft die. This damage can't be reduced in any way. An amplified curse gains
      an additional effect, noted in the curse's description. Creatures that do not have blood are immune to blood
      curses unless you have amplified the curse.

      Once you use this feature, you must finish a short or long rest before you can use it again. You can use Blood
      Maledict twice between rests starting at 6th level, three times starting at 13th level, and four times starting
      at 17th level.

      <p><em>Automation:</em> target a creature, then use a blood curse from your sheet. Each curse spends a use of this
      feature. Choose <strong>Amplified</strong> to amplify it; the hemocraft die is rolled in chat and taken from your hit
      points. Curses that are reactions ask you when they can be used.</p>
    `)
  }));

  /* ---------- 2nd level ---------- */

  docs.push(feat("fighting-style", {
    name: "Fighting Style",
    img: "icons/skills/melee/weapons-crossed-swords-yellow.webp",
    requirements: "Blood Hunter 2",
    description: html(`
      At 2nd level, you adopt a style of fighting as your specialty. Choose one of the following options. You can't
      take a Fighting Style option more than once, even if you later get to choose again.

      - ${link("fs-archery", "Archery")}
      - ${link("fs-dueling", "Dueling")}
      - ${link("fs-great-weapon-fighting", "Great Weapon Fighting")}
      - ${link("fs-two-weapon-fighting", "Two-Weapon Fighting")}
    `)
  }));

  docs.push(feat("crimson-rite", {
    name: "Crimson Rite",
    img: "icons/magic/fire/dagger-rune-enchant-blue-gray.webp",
    requirements: "Blood Hunter 2",
    description: html(`
      Also at 2nd level, you learn to invoke a rite of hemocraft that infuses your weapon strikes with elemental
      energy. As a bonus action, you can activate any rite you know on one weapon you're holding. The effect of the
      rite lasts until you finish a short or long rest. When you activate a rite, you take necrotic damage equal to
      one roll of your hemocraft die. This damage can't be reduced in any way.

      While the rite is in effect, attacks you make with this weapon are magical, and deal extra damage equal to your
      hemocraft die of the type determined by the chosen rite. A weapon can hold only one active rite at a time. Other
      creatures can't gain the benefit of your rite.

      You choose one rite from the crimson rites when you first gain this feature. You learn an additional crimson rite
      at 7th level, and again at 14th level.

      <p><em>Automation:</em> use a rite, or this feature, from your sheet while you hold a weapon. The rite ends automatically when you
      finish a short or long rest, and a new rite replaces any rite already on that weapon.</p>
    `),
    activities: [utilityActivity("crimson-rite:start", {
      name: "Activate a Rite", activation: "special", target: targetNone(), activationCondition: "You are holding a weapon"
    }), utilityActivity("crimson-rite:end", {
      name: "End a Rite", activation: "special", target: targetNone(), activationCondition: "You have an active crimson rite"
    })]
  }));

  /* ---------- 3rd level ---------- */

  docs.push(feat("blood-hunter-order", {
    name: "Blood Hunter Order",
    img: "icons/sundries/flags/banner-symbol-sun-gold-red.webp",
    requirements: "Blood Hunter 3",
    description: html(`
      At 3rd level, you commit to an order of blood hunters whose philosophy will guide you throughout your life: the
      Order of the Ghostslayer, the Order of the Lycan, the Order of the Mutant, or the Order of the Profane Soul. Your
      choice grants you features at 7th level and again at 11th, 15th, and 18th level.
    `)
  }));

  /* ---------- 5th level ---------- */

  docs.push(feat("extra-attack", {
    name: "Extra Attack",
    img: "icons/skills/melee/blade-tips-triple-steel.webp",
    requirements: "Blood Hunter 5",
    description: html(`
      Starting at 5th level, you can attack twice, instead of once, whenever you take the Attack action on your turn.
    `)
  }));

  /* ---------- 6th level ---------- */

  const branded = brandedEffect("brand-of-castigation:branded");
  docs.push(feat("brand-of-castigation", {
    name: "Brand of Castigation",
    img: "icons/magic/symbols/runes-star-pentagon-orange.webp",
    requirements: "Blood Hunter 6",
    usesMax: "1",
    recover: [recovery("sr")],
    description: html(`
      At 6th level, when you damage a creature with a weapon for which you have an active crimson rite, you can channel
      hemocraft magic to sear an arcane brand into that creature (no action required). You always know the direction
      to the branded creature as long as it's on the same plane as you. Further, each time the branded creature deals
      damage to you or a creature you can see within 5 feet of you, the branded creature takes psychic damage equal to
      your Hemocraft modifier (minimum of 1).

      Your brand lasts until you dismiss it or until you use this feature to apply a brand to another creature. Your
      brand can be dispelled with dispel magic, and is treated as a spell with a level equal to half your blood hunter
      level (maximum 9th level).

      Once you use this feature, you can't use it again until you finish a short or long rest.

      <p><em>Automation:</em> after you damage a creature with a rite weapon you're asked whether to brand it. Branding a
      new creature removes your old brand. Retaliation damage is dealt when the branded creature damages you or a creature
      you can see within 5 feet of you. Use <strong>Sense Brand</strong> to learn which way the creature is, and <strong>Dismiss Brand</strong>
      to end it early.</p>
    `),
    activities: [
      utilityActivity("brand-of-castigation:brand", {
        name: "Brand",
        activation: "special",
        activationCondition: "You damage a creature with a weapon that has an active crimson rite.",
        consume: [uses("", "1")],
        target: targetCreature(),
        rng: range("", "any")
      }),
      utilityActivity("brand-of-castigation:sense", {
        name: "Sense Brand", activation: "special", target: targetNone()
      }),
      utilityActivity("brand-of-castigation:dismiss", {
        name: "Dismiss Brand", activation: "special", target: targetNone()
      }),
      damageActivity("brand-of-castigation:retaliation", {
        name: "Retaliation",
        activation: "special",
        activationCondition: "The branded creature damages you or a creature you can see within 5 feet of you.",
        target: targetCreature(),
        rng: range("", "any"),
        damage: [damagePart(BRAND_DAMAGE, "psychic")]
      })
    ],
    effects: [branded]
  }));

  /* ---------- 9th level ---------- */

  docs.push(feat("grim-psychometry", {
    name: "Grim Psychometry",
    img: "icons/magic/perception/eye-ringed-glow-angry-red.webp",
    requirements: "Blood Hunter 9",
    description: html(`
      When you reach 9th level, you gain a supernatural talent for discerning the secrets surrounding mysterious relics
      or places touched by evil. Whenever you make an Intelligence (History) check to recall information about the
      sinister or tragic history of an object you are touching or your current location, you have advantage on the
      check. At the DM's discretion, a suitably high roll might cause your character to experience brief visions of the
      past connected to the object or location.

      <p><em>Automation:</em> use <strong>Read Relic or Place</strong> to roll the History check with advantage.</p>
    `),
    activities: [rollActivity("grim-psychometry:read", "Read Relic or Place", "psychometry",
      "Recalling the sinister or tragic history of an object you touch or your current location")]
  }));

  /* ---------- 10th level ---------- */

  docs.push(feat("dark-augmentation", {
    name: "Dark Augmentation",
    img: "icons/magic/control/silhouette-hold-change-blue.webp",
    requirements: "Blood Hunter 10",
    description: html(`
      Starting at 10th level, the magic of hemocraft suffuses your body to permanently reinforce your resilience. Your
      speed increases by 5 feet, and you have a bonus to Strength, Dexterity, and Constitution saving throws equal to
      your Hemocraft modifier (minimum of +1).

      <p><em>Automation:</em> the bonus is always on. It is included in the saving throw totals on your sheet and
      shows as "Dark Augmentation" in the formula of every Strength, Dexterity and Constitution saving throw.</p>
    `),
    effects: [effect("dark-augmentation:passive", {
      name: "Dark Augmentation",
      img: "icons/magic/control/silhouette-hold-change-blue.webp",
      description: "+5 ft walking speed; bonus to Strength, Dexterity and Constitution saving throws equal to your Hemocraft modifier (minimum +1).",
      transfer: true,
      changes: [
        ["system.attributes.movement.walk", ADD, "5"],
        ["system.abilities.str.bonuses.save", ADD, `+ ${HEMO_MOD}`],
        ["system.abilities.dex.bonuses.save", ADD, `+ ${HEMO_MOD}`],
        ["system.abilities.con.bonuses.save", ADD, `+ ${HEMO_MOD}`],
        ["flags.blood-hunter.darkAugmentation", ADD, "1"]
      ]
    })]
  }));

  /* ---------- 13th level ---------- */

  docs.push(feat("brand-of-tethering", {
    name: "Brand of Tethering",
    img: "icons/magic/control/debuff-chains-shackle-movement-red.webp",
    requirements: "Blood Hunter 13",
    description: html(`
      Starting at 13th level, the psychic damage from your Brand of Castigation increases to twice your Hemocraft
      modifier (minimum of 2). Additionally, a branded creature can't take the Dash action, and if it attempts to
      teleport or to leave its current plane by any means, it takes 4d6 psychic damage and must make a Wisdom saving
      throw. On a failure, the attempt to teleport or leave the plane fails.

      <p><em>Automation:</em> brand damage doubles automatically. When a branded creature uses a spell or feature that
      teleports it, the Tether damage and save are rolled first. Use <strong>Tether</strong> yourself for anything the
      module can't recognise.</p>
    `),
    activities: [saveActivity("brand-of-tethering:tether", {
      name: "Tether",
      activation: "special",
      activationCondition: "A creature branded by you attempts to teleport or leave its current plane.",
      target: targetCreature(),
      rng: range("", "any"),
      ability: "wis",
      onSave: "full",
      damage: [damagePart("4d6", "psychic")]
    })]
  }));

  /* ---------- 14th level ---------- */

  docs.push(feat("hardened-soul", {
    name: "Hardened Soul",
    img: "icons/magic/defensive/shield-barrier-glowing-triangle-red.webp",
    requirements: "Blood Hunter 14",
    description: html(`
      When you reach 14th level, you have advantage on saving throws against being charmed and frightened.

      <p><em>Automation:</em> advantage is added to saves against effects that charm or frighten.</p>
    `),
    effects: [effect("hardened-soul:passive", {
      name: "Hardened Soul",
      img: "icons/magic/defensive/shield-barrier-glowing-triangle-red.webp",
      transfer: true,
      changes: [["flags.blood-hunter.hardenedSoul", ADD, "1"]]
    })]
  }));

  /* ---------- 20th level ---------- */

  docs.push(feat("sanguine-mastery", {
    name: "Sanguine Mastery",
    img: "icons/magic/life/heart-cross-strong-flame-purple-orange.webp",
    requirements: "Blood Hunter 20",
    description: html(`
      Upon reaching 20th level, your mastery of blood magic reaches its height, mitigating your sacrifice and
      empowering your expertise. Once per turn, whenever a blood hunter feature requires you to roll a hemocraft die,
      you can reroll the die and use either roll.

      Additionally, whenever you score a critical hit with a weapon for which you have an active crimson rite, you
      regain one expended use of your Blood Maledict feature.

      <p><em>Automation:</em> you're offered the reroll when a hemocraft die comes up badly, once per turn, and a critical
      hit with a rite weapon gives back a Blood Maledict use. <strong>Regain Blood Maledict</strong> is there in case you
      need to do it by hand.</p>
    `),
    activities: [utilityActivity("sanguine-mastery:regain", {
      name: "Regain Blood Maledict",
      activation: "special",
      activationCondition: "You score a critical hit with a weapon that has an active crimson rite.",
      consume: [uses("blood-maledict", "-1")]
    })]
  }));

  return [["Class Features", docs]];
}
