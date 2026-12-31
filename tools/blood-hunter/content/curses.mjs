import {
  EXPIRES, MODES, damageActivity, damagePart, effect, feat, flagChange, html, hpCost, noMovement, range,
  saveActivity, saveEnds, stunnedSaves, targetCreature, targetEach, targetSelf, useActivity, useMaledict, recovery, utilityActivity
} from "../lib/helpers.mjs";

const { ADD, OVERRIDE } = MODES;

const DAMAGE_TYPES = [
  "acid", "bludgeoning", "cold", "fire", "force", "lightning", "necrotic", "piercing", "poison", "psychic", "radiant",
  "slashing", "thunder"
];

const ACTIVITY_TYPES = { save: saveActivity, damage: damageActivity, utility: utilityActivity };

/**
 * A blood curse. Every curse has an "Invoke" and an "Amplified" activity; both spend a use of Blood Maledict and the
 * amplified one also costs a hemocraft die. What each curse does once it lands is in scripts/curses.js.
 */
function curse(slug, seed, {
  name, img, description, automation, requirements = "Blood Hunter", level = null, activation = "bonus",
  target = targetCreature(), rng = range(30), normal = {}, amplified = {}, activities = [], effects = []
}) {
  const build = (suffix, label, { kind = "utility", consume = [], ...data }, amplify) => ACTIVITY_TYPES[kind](`${seed}:${suffix}`, {
    name: label,
    activation,
    target,
    rng,
    ...data,
    consume: [useMaledict(), ...(amplify ? [hpCost()] : []), ...consume],
    extra: { flags: { "blood-hunter": { curse: slug, amplified: amplify } } }
  });
  return feat(`curse-${slug}`, {
    name,
    img,
    subtype: "bloodCurse",
    requirements,
    level,
    properties: ["mgc"],
    description: html(`${description}

      <p><em>Automation:</em> ${automation}</p>`),
    activities: [build("normal", "Invoke", normal, false), build("amplify", "Amplified", amplified, true), ...activities],
    effects
  });
}

export default function curseDocs() {
  const docs = [];

  /* ---------- Anxious ---------- */

  const fright = "icons/magic/control/fear-fright-white.webp";
  docs.push(curse("anxious", "curse-anxious", {
    name: "Blood Curse of the Anxious",
    img: fright,
    description: `
      As a bonus action, you harry the body or mind of a creature within 30 feet of you, making them susceptible to
      forceful influence. Until the end of your next turn, Charisma (Intimidation) checks made against the cursed
      creature have advantage.

      <strong>Amplify.</strong> The next Wisdom saving throw the cursed creature makes before this curse ends has
      disadvantage.`,
    automation: `anyone who has the cursed creature targeted rolls Intimidation with advantage.`,
    effects: [
      effect("curse-anxious:adv", {
        name: "Blood Curse of the Anxious", img: fright, key: "curse-anxious", expires: EXPIRES.sourceNextTurnEnd,
        description: "Charisma (Intimidation) checks against this creature have advantage."
      }),
      effect("curse-anxious:amp", {
        name: "Anxious (Amplified)", img: fright, key: "curse-anxious-amplified", expires: EXPIRES.sourceNextTurnEnd,
        description: "Disadvantage on this creature's next Wisdom saving throw.",
        special: ["isSave.wis"],
        changes: [flagChange("disadvantage.save.wis")]
      })
    ]
  }));

  /* ---------- Binding ---------- */

  const chains = "icons/magic/control/debuff-chains-shackle-movement-red.webp";
  const bound = [...noMovement(), ["flags.midi-qol.actions.reactionsMax", OVERRIDE, "0"]];
  const binding = effect("curse-binding:bound", {
    name: "Blood Curse of Binding", img: chains, key: "curse-binding", expires: EXPIRES.sourceNextTurnEnd,
    description: "Speed 0 and no reactions.",
    changes: bound
  });
  const bindingAmp = effect("curse-binding:amp", {
    name: "Binding (Amplified)", img: chains, key: "curse-binding-amplified", expires: EXPIRES.minute,
    description: "Speed 0 and no reactions. Strength save at the end of each of its turns to end the curse.",
    changes: [...bound, saveEnds("str", "Blood Curse of Binding")]
  });
  docs.push(curse("binding", "curse-binding", {
    name: "Blood Curse of Binding",
    img: chains,
    description: `
      As a bonus action, you attempt to bind a Large or smaller creature you can see within 30 feet of you, which must
      make a Strength saving throw. On a failure, the cursed creature's speed is reduced to 0 and it can't use reactions
      until the end of your next turn.

      <strong>Amplify.</strong> This curse lasts for 1 minute and can affect any creature regardless of size. The
      cursed creature can repeat the saving throw at the end of each of its turns, ending the curse on itself on a
      success.`,
    automation: `the target's speed and reactions are taken away on a failed save, and the amplified curse rolls the
      repeat save at the end of each of its turns.`,
    normal: { kind: "save", ability: "str", onSave: "none", effects: [binding._id] },
    amplified: { kind: "save", ability: "str", onSave: "none", effects: [bindingAmp._id] },
    effects: [binding, bindingAmp]
  }));

  /* ---------- Bloated Agony ---------- */

  const bloat = "icons/magic/death/skull-horned-worn-fire-blue.webp";
  const swollen = [flagChange("disadvantage.check.str"), flagChange("disadvantage.check.dex")];
  docs.push(curse("bloated-agony", "curse-bloated", {
    name: "Blood Curse of Bloated Agony",
    img: bloat,
    description: `
      As a bonus action, you curse a creature that you can see within 30 feet of you, causing its body to swell until
      the end of your next turn. For the duration, the creature has disadvantage on Strength checks and Dexterity checks,
      and takes 1d8 necrotic damage if it makes more than one attack during its turn.

      <strong>Amplify.</strong> This curse lasts for 1 minute. The cursed creature can make a Constitution saving throw
      at the end of each of its turns, ending the curse on itself on a success.`,
    automation: `the 1d8 is dealt when the creature makes its second attack on its own turn, and the amplified curse
      rolls the repeat save at the end of each of its turns.`,
    effects: [
      effect("curse-bloated:swollen", {
        name: "Blood Curse of Bloated Agony", img: bloat, key: "curse-bloated-agony", expires: EXPIRES.sourceNextTurnEnd,
        description: "Disadvantage on Strength and Dexterity checks. 1d8 necrotic damage if it makes more than one attack on its turn.",
        changes: swollen
      }),
      effect("curse-bloated:amp", {
        name: "Bloated Agony (Amplified)", img: bloat, key: "curse-bloated-agony-amplified", expires: EXPIRES.minute,
        description: "Disadvantage on Strength and Dexterity checks. 1d8 necrotic damage if it makes more than one attack on its turn. Constitution save at the end of each of its turns to end the curse.",
        changes: [...swollen, saveEnds("con", "Blood Curse of Bloated Agony")]
      })
    ]
  }));

  /* ---------- Corrosion (Mutant 15) ---------- */

  const acid = "icons/magic/acid/dissolve-drip-droplet-smoke.webp";
  docs.push(curse("corrosion", "curse-corrosion", {
    name: "Blood Curse of Corrosion",
    img: acid,
    requirements: "Blood Hunter 15 (Order of the Mutant)",
    level: 15,
    description: `
      <em>Prerequisite: 15th level, Order of the Mutant</em>

      As a bonus action, you cause a creature within 30 feet of you to become poisoned. The cursed creature can make a
      Constitution saving throw at the end of each of its turns, ending the curse on itself on a success.

      <strong>Amplify.</strong> The cursed creature takes 4d6 necrotic damage when you inflict this curse, and it takes
      this damage again each time it fails a Constitution saving throw to end the curse.`,
    automation: `the poisoned condition, the repeat save and the amplified damage are all handled for you. With nobody taking
      turns there is no save to roll, so the curse also ends when the fight does, or after a minute outside one.`,
    amplified: { kind: "damage", damage: [damagePart("4d6", "necrotic")] },
    effects: [
      effect("curse-corrosion:poisoned", {
        name: "Blood Curse of Corrosion", img: acid, key: "curse-corrosion", expires: EXPIRES.save, statuses: ["poisoned"],
        description: "Poisoned. Constitution save at the end of each of its turns to end the curse.",
        changes: [saveEnds("con", "Blood Curse of Corrosion")]
      }),
      effect("curse-corrosion:amp", {
        name: "Corrosion (Amplified)", img: acid, key: "curse-corrosion-amplified", expires: EXPIRES.save, statuses: ["poisoned"],
        description: "Poisoned. Constitution save at the end of each of its turns to end the curse, taking 4d6 necrotic damage on a failure.",
        changes: [saveEnds("con", "Blood Curse of Corrosion", ",damageRoll=4d6,damageType=necrotic,saveDamage=nodamage")]
      })
    ]
  }));

  /* ---------- Exorcist (Ghostslayer 15) ---------- */

  const stunned = effect("curse-exorcist:stunned", {
    name: "Exorcist's Backlash", img: "icons/magic/holy/prayer-hands-glowing-yellow.webp", key: "curse-exorcist-backlash",
    description: "Stunned until the end of the blood hunter's next turn.",
    expires: EXPIRES.sourceNextTurnEnd, statuses: ["stunned"], changes: stunnedSaves()
  });
  docs.push(curse("exorcist", "curse-exorcist", {
    name: "Blood Curse of the Exorcist",
    img: "icons/magic/holy/prayer-hands-glowing-yellow.webp",
    requirements: "Blood Hunter 15 (Order of the Ghostslayer)",
    level: 15,
    description: `
      <em>Prerequisite: 15th level, Order of the Ghostslayer</em>

      As a bonus action, you choose one creature you can see within 30 feet of you that is charmed or frightened, or
      which is under a possession effect. The target creature is no longer charmed, frightened, or possessed.

      <strong>Amplify.</strong> A creature that charmed, frightened, or possessed the target of your curse takes 3d6
      psychic damage and must succeed on a Wisdom saving throw or be stunned until the end of your next turn.`,
    automation: `target the creature you want to free, not the one afflicting it. The effects come off by themselves. When
      amplified, <strong>Backlash</strong> is used on whoever caused them; if that can't be worked out you're asked to pick.`,
    activities: [
      saveActivity("curse-exorcist:backlash", {
        name: "Backlash", activation: "special", activationCondition: "Amplified: the creature that charmed, frightened or possessed the target",
        target: targetCreature(), rng: range("", "any"), ability: "wis", onSave: "full",
        damage: [damagePart("3d6", "psychic")], effects: [stunned._id]
      })
    ],
    effects: [stunned]
  }));

  /* ---------- Exposure ---------- */

  const beam = "icons/magic/unholy/beam-impact-green.webp";
  docs.push(curse("exposure", "curse-exposure", {
    name: "Blood Curse of Exposure",
    img: beam,
    activation: "reaction",
    description: `
      When a creature you can see within 30 feet of you takes damage from an attack or spell, you can use your reaction
      to temporarily weaken its resilience. Until the end of the target's next turn, it loses resistance to all the
      damage types dealt by the triggering attack or spell (including for that triggering effect).

      <strong>Amplify.</strong> The target instead loses invulnerability to the damage types of the triggering attack or
      spell, but has resistance to those damage types until the end of its next turn.`,
    automation: `you're asked when a creature in range is about to shrug off damage with a resistance or immunity, in time
      for the curse to change that damage. Used from the sheet, it asks which damage types to strip.`,
    effects: [
      effect("curse-exposure:weak", {
        name: "Blood Curse of Exposure", img: beam, key: "curse-exposure", expires: EXPIRES.targetNextTurnEnd,
        description: "Loses resistance to the damage types of the triggering attack or spell."
      }),
      effect("curse-exposure:amp", {
        name: "Exposure (Amplified)", img: beam, key: "curse-exposure-amplified", expires: EXPIRES.targetNextTurnEnd,
        description: "Immunity to the damage types of the triggering attack or spell becomes resistance."
      })
    ]
  }));

  /* ---------- Eyeless ---------- */

  const eyes = "icons/skills/wounds/injury-eyes-blood-red.webp";
  docs.push(curse("eyeless", "curse-eyeless", {
    name: "Blood Curse of the Eyeless",
    img: eyes,
    activation: "reaction",
    description: `
      When a creature you can see within 30 feet of you makes an attack, you can use your reaction to roll one hemocraft
      die and subtract the number rolled from the creature's attack roll. You can choose to use this feature after the
      creature's roll, but before the DM determines whether the attack hits or misses. The creature is immune to this
      curse if it is immune to the blinded condition.

      <strong>Amplify.</strong> You apply this curse to all the creature's attack rolls until the end of the creature's
      turn. You roll separately for each affected attack.`,
    automation: `you're asked when an enemy in range rolls an attack the curse could turn into a miss, and the die is
      taken off that roll. Used from the sheet, it rolls the die to chat for the DM to subtract.`,
    effects: [
      effect("curse-eyeless:amp", {
        name: "Blood Curse of the Eyeless", img: eyes, key: "curse-eyeless", expires: EXPIRES.targetTurnEnd,
        description: "Subtracts a hemocraft die from each of this creature's attack rolls until the end of its turn.",
        changes: ["mwak", "rwak", "msak", "rsak"].map(t => [`system.bonuses.${t}.attack`, ADD, "-@hemocraft.die[Eyeless]"])
      })
    ]
  }));

  /* ---------- Fallen Puppet ---------- */

  docs.push(curse("fallen-puppet", "curse-fallen-puppet", {
    name: "Blood Curse of the Fallen Puppet",
    img: "icons/magic/death/skull-humanoid-worn-teal.webp",
    activation: "reaction",
    description: `
      When a creature you can see within 30 feet of you drops to 0 hit points, you can use your reaction to instill that
      creature with a final act of aggression. The creature immediately makes one weapon attack against a target of your
      choice within its range.

      <strong>Amplify.</strong> You can first cause the cursed creature to move up to half its speed, and you grant a
      bonus to its attack roll equal to your Hemocraft modifier (minimum of +1).`,
    automation: `you're asked when a creature in range drops to 0 hit points. You pick its weapon and its victim, and the
      attack is rolled for it. When amplified, the DM is told how far it can be moved first.`
  }));

  /* ---------- Howl (Lycan 18) ---------- */

  const howlImg = "icons/creatures/mammals/wolf-howl-moon-gray.webp";
  const frightened = effect("curse-howl:fright", {
    name: "Blood Curse of the Howl", img: howlImg, key: "curse-howl", expires: EXPIRES.sourceNextTurnEnd,
    description: "Frightened of the blood hunter.", statuses: ["frightened"]
  });
  docs.push(curse("howl", "curse-howl", {
    name: "Blood Curse of the Howl",
    img: howlImg,
    requirements: "Blood Hunter 18 (Order of the Lycan)",
    level: 18,
    activation: "action",
    description: `
      <em>Prerequisite: 18th level, Order of the Lycan</em>

      As an action, you unleash a bloodcurdling howl. Each creature within 30 feet of you that can hear you must succeed
      on a Wisdom saving throw or become frightened of you until the end of your next turn. If a creature fails its
      saving throw by 5 or more, it is stunned while frightened in this way. A creature that succeeds on its saving
      throw is immune to this blood curse for the next 24 hours.

      You can choose any number of creatures you can see to be unaffected by the howl.

      <strong>Amplify.</strong> The range of this curse increases to 60 feet.`,
    automation: `it reaches every enemy in range. You're asked who has to save if you had only some of them targeted, or if there
      are bystanders. The stun and the 24 hour immunity are tracked for you.`,
    target: targetEach(),
    rng: range("self"),
    normal: { kind: "save", ability: "wis", onSave: "none", effects: [frightened._id] },
    amplified: { kind: "save", ability: "wis", onSave: "none", effects: [frightened._id] },
    effects: [
      frightened,
      effect("curse-howl:stun", {
        name: "Howl: Stunned", img: howlImg, key: "curse-howl-stunned", expires: EXPIRES.sourceNextTurnEnd,
        description: "Failed the save by 5 or more.", statuses: ["stunned"], changes: stunnedSaves()
      }),
      effect("curse-howl:immune", {
        name: "Immune to the Howl", img: howlImg, key: "curse-howl-immune", duration: { seconds: 86400 },
        description: "Succeeded on the save against this blood hunter's howl in the last 24 hours."
      })
    ]
  }));

  /* ---------- Marked ---------- */

  const rune = "icons/magic/symbols/runes-triangle-orange.webp";
  docs.push(curse("marked", "curse-marked", {
    name: "Blood Curse of the Marked",
    img: rune,
    description: `
      As a bonus action, you mark a creature that you can see within 30 feet of you. Until the end of your turn,
      whenever you hit the cursed creature with a weapon for which you have an active crimson rite, you roll an
      additional hemocraft die when determining the extra damage from the rite.

      <strong>Amplify.</strong> The next attack roll you make against the target before the end of your turn has
      advantage.`,
    automation: `the extra die and the advantage are added to your attack rolls. Use it before you attack.`,
    effects: [
      effect("curse-marked:mark", {
        name: "Blood Curse of the Marked", img: rune, key: "curse-marked", expires: EXPIRES.sourceTurnEnd,
        description: "The blood hunter's rite weapons deal one more hemocraft die to this creature."
      }),
      effect("curse-marked:amp", {
        name: "Marked (Amplified)", img: rune, key: "curse-marked-amplified", expires: EXPIRES.sourceTurnEnd,
        description: "The blood hunter's next attack against this creature has advantage."
      })
    ]
  }));

  /* ---------- Muddled Mind ---------- */

  const swirl = "icons/magic/control/hypnosis-mesmerism-watch.webp";
  const concentrationDisadvantage = ["system.attributes.concentration.roll.mode", ADD, "-1"];
  docs.push(curse("muddled-mind", "curse-muddled", {
    name: "Blood Curse of the Muddled Mind",
    img: swirl,
    description: `
      As a bonus action, you curse a creature that you can see within 30 feet of you that is concentrating on a spell or
      using a feature that requires concentration. That creature has disadvantage on the next Constitution saving throw
      it makes to maintain concentration before the end of your next turn.

      <strong>Amplify.</strong> The cursed creature has disadvantage on all Constitution saving throws made to maintain
      concentration until the end of your next turn.`,
    automation: `the disadvantage applies to the target's concentration saves by itself.`,
    effects: [
      effect("curse-muddled:next", {
        name: "Muddled Mind", img: swirl, key: "curse-muddled-mind", expires: EXPIRES.sourceNextTurnEnd,
        description: "Disadvantage on its next concentration save.",
        changes: [concentrationDisadvantage]
      }),
      effect("curse-muddled:amp", {
        name: "Muddled Mind (Amplified)", img: swirl, key: "curse-muddled-mind-amplified", expires: EXPIRES.sourceNextTurnEnd,
        description: "Disadvantage on concentration saves.",
        changes: [concentrationDisadvantage]
      })
    ]
  }));

  /* ---------- Soul Eater (Profane Soul 18) ---------- */

  const orb = "icons/magic/unholy/orb-glowing-purple.webp";
  docs.push(curse("soul-eater", "curse-soul-eater", {
    name: "Blood Curse of the Soul Eater",
    img: orb,
    requirements: "Blood Hunter 18 (Order of the Profane Soul)",
    level: 18,
    activation: "reaction",
    target: targetSelf(),
    description: `
      <em>Prerequisite: 18th level, Order of the Profane Soul</em>

      When a creature that isn't a construct or undead is reduced to 0 hit points within 30 feet of you, you can use your
      reaction to offer their life energy to your patron in exchange for power. Until the end of your next turn, you
      make attacks with advantage and you have resistance to all damage.

      <strong>Amplify.</strong> Additionally, you regain an expended warlock spell slot. Once you've amplified this blood
      curse, you must finish a long rest before you can amplify it again.`,
    automation: `you're asked when a living creature in range drops to 0 hit points.`,
    amplified: { consume: [useActivity()], activityUses: { spent: 0, max: "1", recovery: [recovery("lr")] } },
    effects: [
      effect("curse-soul-eater:buff", {
        name: "Soul Eater", img: orb, key: "curse-soul-eater", expires: EXPIRES.sourceNextTurnEnd,
        description: "Advantage on attacks and resistance to all damage.",
        changes: [
          flagChange("advantage.attack.all"),
          ...DAMAGE_TYPES.map(t => ["system.traits.dr.value", ADD, t])
        ]
      })
    ]
  }));

  return [["Blood Curses", docs]];
}
