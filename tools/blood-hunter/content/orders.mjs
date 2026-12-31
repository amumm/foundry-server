import {
  EXPIRES, HEMO_DIE, HEMO_MOD, MODES, attackActivity, castActivity, damageActivity, damagePart, effect, feat, flagChange,
  healActivity, html, icon, makeId, naturalWeapon, range, recovery, ref, saveActivity, srdSpell, stats, stunnedSaves, targetCreature,
  targetNone, targetSelf, useActivity, useMaledict, usePactSlot, uses, utilityActivity
} from "../lib/helpers.mjs";

const { ADD, OVERRIDE } = MODES;

const DAMAGE_REDUCED = ["bludgeoning", "piercing", "slashing"];

/* -------------------------------------------- */
/*  Builders                                    */
/* -------------------------------------------- */

function grant(level, slugs) {
  return {
    _id: makeId(`order-grant-${level}-${slugs.join("-")}`),
    type: "ItemGrant",
    configuration: {
      items: slugs.map(s => ({ uuid: ref(s), optional: false })),
      optional: false,
      spell: null
    },
    value: {},
    level,
    title: "Features"
  };
}

function choice(seed, title, { type = "feat", pool, levels, subtype = "", spellLevel = "", spell = null, allowDrops = false, hint = "" }) {
  return {
    _id: makeId(seed),
    type: "ItemChoice",
    configuration: {
      choices: Object.fromEntries(Object.entries(levels).map(([level, c]) => [
        level, typeof c === "number" ? { count: c, replacement: false } : { count: c.count, replacement: true }
      ])),
      allowDrops,
      type,
      pool: pool.map(uuid => ({ uuid })),
      restriction: { type: type === "feat" ? "class" : "", subtype, level: spellLevel, list: [] },
      spell
    },
    value: { added: {}, replaced: {} },
    title,
    hint
  };
}

function subclass(slug, { name, img, description, advancement, spellcasting = null }) {
  return {
    _slug: slug,
    _id: makeId(`subclass:${slug}`),
    name,
    type: "subclass",
    img: icon(img),
    system: {
      description: { value: html(description), chat: "" },
      source: { custom: "Blood Hunter (Critical Role)", book: "", page: "", license: "", rules: "2014", revision: 1 },
      identifier: slug.replace(/^order-/, ""),
      classIdentifier: "blood-hunter",
      spellcasting: spellcasting ?? { progression: "none", ability: "", preparation: {} },
      advancement
    },
    effects: [],
    folder: null,
    sort: 0,
    ownership: { default: 0 },
    flags: {},
    _stats: stats()
  };
}

const orderFeat = (slug, data) => feat(slug, { ...data, type: "class", subtype: "orderFeature" });

const passive = (seed, name, img, changes, description = "") => effect(seed, {
  name, img, description, changes, transfer: true
});

const onHunter = own => ({ extra: { flags: { "blood-hunter": own } } });

/* -------------------------------------------- */
/*  Ghostslayer                                 */
/* -------------------------------------------- */

function ghostslayer() {
  const ribbons = "icons/magic/movement/abstract-ribbons-red-orange.webp";
  const feats = [
    orderFeat("gs-curse-specialist", {
      name: "Curse Specialist",
      img: "icons/magic/unholy/hand-marked-pink.webp",
      requirements: "Blood Hunter 3 (Order of the Ghostslayer)",
      description: html(`You gain an additional use of your Blood Maledict feature. In addition, your blood curses can
        target any creature, whether it has blood or not.

        <p><em>Automation:</em> always on. The extra use is in your Blood Maledict.</p>`),
      effects: [passive("gs-curse-specialist", "Curse Specialist", "icons/magic/unholy/hand-marked-pink.webp", [
        ["flags.blood-hunter.maledictBonus", ADD, "1"], ["flags.blood-hunter.curseSpecialist", ADD, "1"]
      ])]
    }),

    orderFeat("gs-aether-walk", {
      name: "Aether Walk",
      img: ribbons,
      requirements: "Blood Hunter 7 (Order of the Ghostslayer)",
      usesMax: "@hemocraft.aetherUses",
      recover: [recovery("sr")],
      description: html(`
        Upon reaching 7th level, at the start of your turn, if you aren't incapacitated, you can magically step into the
        veil between the planes. While you walk there you can move through other creatures and objects as if they were
        difficult terrain, and you can see and affect creatures and objects on the Ethereal Plane. You take 1d10 force
        damage if you end your turn inside an object.

        This lasts for a number of rounds equal to your Hemocraft modifier (minimum of 1 round). If it ends while you are
        inside an object, you are shunted to the nearest unoccupied space and take force damage equal to twice the number of
        feet you moved.

        Once you use this feature, you must finish a short or long rest before you can use it again. At 15th level you can
        use it twice between rests.

        <p><em>Automation:</em> while it lasts your token uses the <strong>Aether Walk</strong> movement type, so it passes
        through walls and creatures, and only those spaces cost double. It ends by itself after the right number of rounds. Use
        <strong>Ended Turn in an Object</strong> and <strong>Shunted</strong> for the damage.</p>
      `),
      activities: [
        utilityActivity("gs-aether-walk:activate", {
          name: "Aether Walk", activation: "special", activationCondition: "Start of your turn", target: targetSelf(),
          consume: [uses("", "1")]
        }),
        utilityActivity("gs-aether-walk:end", { name: "End Aether Walk", activation: "special", target: targetNone() }),
        damageActivity("gs-aether-walk:object", {
          name: "Ended Turn in an Object", activation: "special", target: targetSelf(),
          damage: [damagePart("1d10", "force")]
        }),
        utilityActivity("gs-aether-walk:shunted", {
          name: "Shunted", activation: "special", target: targetNone(),
          activationCondition: "Aether Walk ended while you were inside an object"
        })
      ],
      effects: [effect("gs-aether-walk:active", {
        name: "Aether Walk", img: ribbons, key: "aether-walk", expires: EXPIRES.rounds, own: { rounds: "@hemocraft.rounds" },
        description: "Moves through creatures and objects as difficult terrain. Sees and affects the Ethereal Plane.",
        changes: [["flags.blood-hunter.aetherWalk", OVERRIDE, "1"]]
      })]
    }),

    orderFeat("gs-brand-of-sundering", {
      name: "Brand of Sundering",
      img: "icons/magic/symbols/runes-star-pentagon-orange.webp",
      requirements: "Blood Hunter 11 (Order of the Ghostslayer)",
      description: html(`
        Whenever you hit a creature with a weapon for which you have an active crimson rite, you roll an additional
        hemocraft die when determining the extra damage from the rite. A creature branded by you that is incorporeal can't
        move through other creatures or objects.

        <p><em>Automation:</em> the extra die is always on. Whether an incorporeal creature is held is up to the DM.</p>`),
      effects: [passive("gs-sundering", "Brand of Sundering", "icons/magic/symbols/runes-star-pentagon-orange.webp",
        [["flags.blood-hunter.sundering", ADD, "1"]])]
    }),

    orderFeat("gs-rite-revival", {
      name: "Rite Revival",
      img: "icons/magic/life/heart-cross-strong-flame-blue.webp",
      requirements: "Blood Hunter 18 (Order of the Ghostslayer)",
      description: html(`If you have one or more crimson rites active and you are reduced to 0 hit points but don't die
        outright, you can choose to have all your active crimson rites end and drop to 1 hit point instead.

        <p><em>Automation:</em> this happens by itself.</p>`)
    })
  ];

  return [subclass("order-ghostslayer", {
    name: "Order of the Ghostslayer",
    img: "icons/weapons/swords/sword-gold-holy.webp",
    description: `The oldest blood hunter order, dedicated to destroying undeath.`,
    advancement: [
      grant(3, ["rite-dawn", "gs-curse-specialist"]),
      grant(7, ["gs-aether-walk"]),
      grant(11, ["gs-brand-of-sundering"]),
      grant(15, ["curse-exorcist"]),
      grant(18, ["gs-rite-revival"])
    ]
  }), ...feats];
}

/* -------------------------------------------- */
/*  Lycan                                       */
/* -------------------------------------------- */

function lycan() {
  const howl = "icons/creatures/mammals/wolf-howl-moon-gray.webp";
  const feats = [
    orderFeat("ly-heightened-senses", {
      name: "Heightened Senses",
      img: "icons/magic/perception/eye-ringed-glow-angry-red.webp",
      requirements: "Blood Hunter 3 (Order of the Lycan)",
      description: html(`You have advantage on Wisdom (Perception) checks that rely on hearing or smell.

        <p><em>Automation:</em> use <strong>Listen or Smell</strong> to roll Perception with advantage. Perception that
        relies on sight is rolled from your skill list as usual.</p>`),
      activities: [utilityActivity("ly-senses:roll", {
        name: "Listen or Smell", activation: "special", target: targetNone(),
        ...onHunter({ roll: "senses" })
      })]
    }),

    orderFeat("ly-hybrid-transformation", {
      name: "Hybrid Transformation",
      img: howl,
      requirements: "Blood Hunter 3 (Order of the Lycan)",
      usesMax: "@lycan.transformations",
      recover: [recovery("sr")],
      description: html(`
        As a bonus action, transform into a hybrid form for up to 1 hour. You can speak, use equipment, and wear armor in
        this form. You can revert to your normal form as a bonus action, and you revert automatically if you fall
        unconscious, drop to 0 hit points, or die.

        - <strong>Feral Might:</strong> advantage on Strength checks and saving throws, and a bonus to melee damage rolls
          (+1, +2 at 11th level, +3 at 18th level).
        - <strong>Resilient Hide:</strong> resistance to bludgeoning, piercing and slashing damage from nonmagical attacks not
          made with silvered weapons, and +1 AC while not wearing heavy armor.
        - <strong>Predatory Strikes:</strong> your unarmed strikes deal 1d6 slashing or bludgeoning damage (1d8 at 11th level)
          and can use Dexterity. When you take the Attack action with an unarmed strike, you can make one unarmed strike as a
          bonus action. You can apply a crimson rite to your unarmed strikes, which count as one weapon.
        - <strong>Bloodlust:</strong> if you start your turn below half your hit points, make a DC 8 Wisdom saving throw. On a
          failure you must move toward the nearest creature (picked at random if several are equally near) and use the Attack
          action against it. You fail automatically while concentrating on a spell or raging.

        <p><em>Automation:</em> using it again reverts you without spending a use. The module posts your AC and speed before
        and after, swaps your portrait and token art (set them with <strong>Hybrid Forms</strong> in the &#8942; menu at the top of
        your sheet), adds Feral Might to melee damage, and rolls Bloodlust and Lycan Regeneration at the start of your turn.</p>
      `),
      activities: [utilityActivity("ly-hybrid:toggle", {
        name: "Transform or Revert", activation: "bonus", consume: [uses("", "1")], target: targetSelf()
      })],
      effects: [effect("ly-hybrid-form", {
        name: "Hybrid Transformation",
        img: howl,
        key: "hybrid",
        // Putting on heavy armor takes the AC bonus away, so it can't be fixed when they transform
        own: { endsOnRest: true, live: true },
        description: html(`
          - <strong>Feral Might:</strong> advantage on Strength checks and saves; bonus to melee damage (shown as
          "Feral Might" on damage rolls).
          - <strong>Resilient Hide:</strong> resistance to nonmagical, non-silvered bludgeoning, piercing and slashing; +1 AC
          unless wearing heavy armor.
          - <strong>Predatory Strikes:</strong> use the Predatory Strikes weapon for unarmed strikes.
        `),
        duration: { seconds: 3600 },
        changes: [
          flagChange("advantage.check.str"), flagChange("advantage.save.str"),
          ...DAMAGE_REDUCED.map(t => ["system.traits.dr.value", ADD, t]),
          ["system.attributes.ac.bonus", ADD, "+ @lycan.resilientHide"],
          ["flags.blood-hunter.lycanHybrid", ADD, "1"]
        ]
      })]
    }),

    naturalWeapon("ly-predatory-strikes", {
      name: "Predatory Strikes",
      img: "icons/creatures/claws/claw-bear-paw-swipe-brown.webp",
      description: html(`
        Your unarmed strike. It uses the higher of your Strength or Dexterity modifier for attack and damage rolls.
        Outside hybrid form it deals 1 + that modifier bludgeoning damage.

        While in hybrid form it deals 1d6 slashing or bludgeoning damage (1d8 at 11th level), and Improved Predatory
        Strikes adds +1 to attack rolls at 7th level (+2 at 11th, +3 at 18th). Your crimson rite can be applied to it.
        The damage is slashing, unless bludgeoning gets past the target's defenses better.

        <p>Use <strong>Strike</strong> as part of the Attack action and <strong>Bonus Strike</strong> for the extra
        unarmed strike after you take the Attack action with an unarmed strike.</p>
      `),
      damageFormula: "@lycan.strikeDie + @mod",
      damageTypes: ["slashing"],
      properties: ["fin"],
      activities: [
        attackActivity("ly-predatory:strike", { name: "Strike", classification: "unarmed", activation: "action" }),
        attackActivity("ly-predatory:bonus", {
          name: "Bonus Strike", classification: "unarmed", activation: "bonus",
          activationCondition: "Hybrid form, after you take the Attack action with an unarmed strike"
        })
      ]
    }),

    orderFeat("ly-stalkers-prowess", {
      name: "Stalker's Prowess",
      img: "icons/magic/movement/trail-streak-zigzag-yellow.webp",
      requirements: "Blood Hunter 7 (Order of the Lycan)",
      description: html(`
        Your speed increases by 10 feet, and your long jump distance increases by 10 feet and high jump by 3 feet.

        <strong>Improved Predatory Strikes:</strong> while in hybrid form you gain +1 to attack rolls with unarmed strikes
        (+2 at 11th level, +3 at 18th level).

        <p><em>Automation:</em> the attack bonus shows as "Improved Predatory Strikes" in the attack roll formula. The GM can
        make the speed bonus apply only in hybrid form in the module settings.</p>
      `),
      effects: [passive("ly-stalker", "Stalker's Prowess", "icons/magic/movement/trail-streak-zigzag-yellow.webp", [
        ["system.attributes.movement.walk", ADD, "@lycan.stalkerSpeed"], ["flags.blood-hunter.stalkerProwess", ADD, "1"]
      ])]
    }),

    orderFeat("ly-advanced-transformation", {
      name: "Advanced Transformation",
      img: howl,
      requirements: "Blood Hunter 11 (Order of the Lycan)",
      description: html(`
        You can use Hybrid Transformation twice between rests.

        <strong>Lycan Regeneration:</strong> at the start of each of your turns in hybrid form, if you have fewer than half
        your hit points but at least 1, you regain hit points equal to 1 + your Constitution modifier (minimum of 1).

        <p><em>Automation:</em> the healing happens at the start of your turn.</p>`),
      effects: [passive("ly-advanced", "Advanced Transformation", howl, [["flags.blood-hunter.lycanRegen", ADD, "1"]])]
    }),

    orderFeat("ly-brand-voracious", {
      name: "Brand of the Voracious",
      img: "icons/magic/symbols/runes-star-pentagon-orange.webp",
      requirements: "Blood Hunter 15 (Order of the Lycan)",
      description: html(`You have advantage on the saving throw for your bloodlust while in hybrid form. While in hybrid
        form, you have advantage on attack rolls against a creature branded by you.

        <p><em>Automation:</em> always on while you are in hybrid form.</p>`),
      effects: [passive("ly-voracious", "Brand of the Voracious", "icons/magic/symbols/runes-star-pentagon-orange.webp",
        [["flags.blood-hunter.brandVoracious", ADD, "1"]])]
    }),

    orderFeat("ly-hybrid-mastery", {
      name: "Hybrid Transformation Mastery",
      img: howl,
      requirements: "Blood Hunter 18 (Order of the Lycan)",
      description: html(`You can use Hybrid Transformation an unlimited number of times, and it has no time limit. You also
        learn the Blood Curse of the Howl, which doesn't count against the number of blood curses you know.

        <p><em>Automation:</em> transforming takes no uses, and the form stays through a short rest. It ends when you
        revert, fall unconscious, drop to 0 hit points, die, or finish a long rest.</p>`)
    })
  ];

  return [subclass("order-lycan", {
    name: "Order of the Lycan",
    img: howl,
    description: `Blood hunters who harness lycanthropy through the Taming.`,
    advancement: [
      grant(3, ["ly-heightened-senses", "ly-hybrid-transformation", "ly-predatory-strikes"]),
      grant(7, ["ly-stalkers-prowess"]),
      grant(11, ["ly-advanced-transformation"]),
      grant(15, ["ly-brand-voracious"]),
      grant(18, ["curse-howl", "ly-hybrid-mastery"])
    ]
  }), ...feats];
}

/* -------------------------------------------- */
/*  Mutant                                      */
/* -------------------------------------------- */

export const MUTAGENS = [
  "aether", "alluring", "celerity", "conversant", "cruelty", "deftness", "embers", "gelid", "impermeable", "mobility",
  "nighteye", "percipient", "potency", "precision", "rapidity", "reconstruction", "sagacity", "shielded", "unbreakable",
  "vermillion"
];

function mutant() {
  const cauldron = "icons/skills/toxins/cauldron-bubbles-overflow-green.webp";
  const rune = "icons/magic/symbols/runes-star-pentagon-orange.webp";
  const stunned = effect("mu-brand-axiom:stunned", {
    name: "Brand of Axiom", img: rune, key: "axiom-stunned", expires: EXPIRES.sourceNextTurnEnd, statuses: ["stunned"],
    changes: stunnedSaves(),
    description: "Forced back into its true form and stunned until the end of the blood hunter's next turn."
  });
  const feats = [
    orderFeat("mu-mutagencraft", {
      name: "Mutagencraft",
      img: cauldron,
      requirements: "Blood Hunter 3 (Order of the Mutant)",
      usesMax: "@mutant.vials",
      recover: [recovery("sr")],
      description: html(`
        You know four mutagen formulas and learn another at 7th, 11th, 15th, and 18th level. Each time you learn one, you can
        also replace a formula you know with another.

        When you finish a short or long rest, you can concoct one mutagen (two at 7th level, three at 15th) from the formulas
        you know. As a bonus action you can consume a mutagen, and its effects last until you finish a short or long rest
        unless it says otherwise. As an action you can flush all mutagens from your system, ending their effects. Mutagens
        affect only you, and any you haven't consumed become inert at the end of your next rest.

        <p><em>Automation:</em> after a rest you're asked what to concoct, or use <strong>Concoct Mutagens</strong> to choose
        later. Then use <strong>Consume</strong> on a mutagen, or <strong>Drink a Mutagen</strong> here to pick one from a
        list. If you skip choosing, you can still consume any formula you know until your mutagens run out.</p>
      `),
      activities: [
        utilityActivity("mu-mutagencraft:drink", { name: "Drink a Mutagen", activation: "bonus", target: targetNone() }),
        utilityActivity("mu-mutagencraft:concoct", {
          name: "Concoct Mutagens", activation: "special", activationCondition: "When you finish a short or long rest",
          target: targetNone()
        }),
        utilityActivity("mu-mutagencraft:flush", { name: "Flush Mutagens", activation: "action", target: targetNone() })
      ]
    }),

    orderFeat("mu-strange-metabolism", {
      name: "Strange Metabolism",
      img: "icons/magic/life/heart-cross-strong-green.webp",
      requirements: "Blood Hunter 7 (Order of the Mutant)",
      usesMax: "1",
      recover: [recovery("lr")],
      description: html(`You have immunity to poison damage and the poisoned condition. As a bonus action, you can ignore the
        negative side effect of one mutagen affecting you for 1 minute. Once you do, you can't do so again until you finish a
        long rest.

        <p><em>Automation:</em> the side effect is switched off for a minute and then comes back.</p>`),
      activities: [utilityActivity("mu-metabolism:purge", {
        name: "Ignore Mutagen Side Effect", activation: "bonus", consume: [uses("", "1")], target: targetNone()
      })],
      effects: [
        passive("mu-metabolism", "Strange Metabolism", "icons/magic/life/heart-cross-strong-green.webp", [
          ["system.traits.di.value", ADD, "poison"],
          ["system.traits.ci.value", ADD, "poisoned"]
        ]),
        effect("mu-metabolism:suspended", {
          name: "Strange Metabolism", img: "icons/magic/life/heart-cross-strong-green.webp", key: "metabolism",
          expires: EXPIRES.minute, description: "Ignoring a mutagen's side effect.", own: { endsOnRest: true }
        })
      ]
    }),

    orderFeat("mu-brand-axiom", {
      name: "Brand of Axiom",
      img: rune,
      requirements: "Blood Hunter 11 (Order of the Mutant)",
      description: html(`
        When you brand a creature, any illusions disguising it or making it invisible end, and it can't benefit from such
        magic while branded. If it has changed its shape, or tries to while branded, it must succeed on a Wisdom saving throw
        or return to its true form and be stunned until the end of your next turn.

        <p><em>Automation:</em> invisibility and illusions such as Blur, Disguise Self or Mirror Image are removed when you
        brand a creature, and invisibility is kept off it. The save is rolled when a
        branded creature is in, or takes, another form that the game knows about. Use <strong>Force True Form</strong> for
        anything else.</p>`),
      activities: [saveActivity("mu-brand-axiom:revert", {
        name: "Force True Form",
        activation: "special",
        activationCondition: "A creature branded by you is in, or tries to take, another form",
        ability: "wis", onSave: "none",
        target: targetCreature(), rng: range("", "any"),
        effects: [stunned._id]
      })],
      effects: [stunned]
    }),

    orderFeat("mu-exalted-mutation", {
      name: "Exalted Mutation",
      img: cauldron,
      requirements: "Blood Hunter 18 (Order of the Mutant)",
      usesMax: HEMO_MOD,
      recover: [recovery("lr")],
      description: html(`As a bonus action, you can end one mutagen currently affecting you and have another formula you know
        take effect in its place. You can do this a number of times equal to your Hemocraft modifier (minimum of once), and
        you regain all uses when you finish a long rest.

        <p><em>Automation:</em> you pick which mutagen to end and which to start. It doesn't use up a concocted mutagen.</p>`),
      activities: [utilityActivity("mu-exalted:swap", {
        name: "Exalted Mutation", activation: "bonus", consume: [uses("", "1")], target: targetNone()
      })]
    })
  ];

  return [subclass("order-mutant", {
    name: "Order of the Mutant",
    img: cauldron,
    description: `Alchemical mutagens alter body and mind for battle.`,
    advancement: [
      grant(3, ["mu-mutagencraft"]),
      choice("mu-formulas", "Mutagen Formulas", {
        pool: MUTAGENS.map(m => ref(`mutagen-${m}`)), subtype: "mutagen",
        levels: { 3: 4, 7: { count: 1 }, 11: { count: 1 }, 15: { count: 1 }, 18: { count: 1 } }
      }),
      grant(7, ["mu-strange-metabolism"]),
      grant(11, ["mu-brand-axiom"]),
      grant(15, ["curse-corrosion"]),
      grant(18, ["mu-exalted-mutation"])
    ]
  }), ...feats];
}

/* -------------------------------------------- */
/*  Profane Soul                                */
/* -------------------------------------------- */

const SPELL_IDS = {
  blur: "UDUnlfPsOAbq2RSE", "lesser-restoration": "F0GsG0SJzsIOacwV", "gust-of-wind": "FSMy6VAjDnXY9vWz",
  "scorching-ray": "7u2obDvuvtZBkTfq", "detect-thoughts": "ppWAAEul0QHtm4er", "branding-smite": "7UwUjJ6owIQkEPrs",
  "blindness-deafness": "zwGsAv6kmwzYGhh3", silence: "5VhqFROQYjr1P9lp", slow: "yqUDoxk4x0NWG5Bz",
  revivify: "LmRHHMtplpxr9fX6", "lightning-bolt": "IyikgTEOTv701jgQ", fireball: "ztgcdrWPshKRpFd0",
  "protection-from-energy": "j8NtLXOOJ3GAKF8I", haste: "Szvk5FEVQW3uhJi5", blink: "GSvLWcdCZLQkilXT",
  "speak-with-dead": "I2LUSF5ogc7Bj62e", "bestow-curse": "pO4zGe5LmFIYqJiL"
};
const spellUuid = key => (key === "phantasmal-force" ? ref("spell-phantasmal-force") : srdSpell(SPELL_IDS[key]));

/** The warlock spell list in the system's SRD compendium. Anything else can be dropped onto the level-up window. */
const WARLOCK_CANTRIPS = {
  "Chill Touch": "vrN18tbTw7io5MWd", "Eldritch Blast": "Z9p1vezIn95jw1Yw", "Mage Hand": "Utk1OQRwYkMkFRD3",
  "Minor Illusion": "oIzA2MEHwxhtQneU", "Poison Spray": "g2u9PYfqWQAyg9OI", Prestidigitation: "udsLtG0BugXHR2JQ",
  "True Strike": "mGGlcLdggHwcL7MG"
};
const WARLOCK_SPELLS = {
  "Charm Person": "eS7XnnApoxRxYXPs", "Comprehend Languages": "4dSvfvTy2ZIJ3K4k", "Expeditious Retreat": "zPGohqJRir6MyQ3U",
  "Hellish Rebuke": "22dPoeXfaaAv4K3h", "Illusory Script": "82jM6qD9axLJsTrH",
  "Protection from Evil and Good": "xmDBqZhRVrtLP8h2", "Unseen Servant": "ccduLIvutyNqvkgv",
  Darkness: "S7VbUetIfVT7B6Eq", Enthrall: "30ZgXtijJVCxQk5N", "Hold Person": "3Lo9boi7P2ro6QV4",
  Invisibility: "1N8dDMMgZ1h1YJ3B", "Mirror Image": "X4c8xCkmF8U9HUMz", "Misty Step": "wqfAVANuQonNBgnL",
  "Ray of Enfeeblement": "ODhLKBxLnvvLOnw1", Shatter: "wJKpSvSTbSkTjqyb", "Spider Climb": "KJRVzeMQXPj8Gtyx",
  Suggestion: "zMAWdyc8UVb37BK4", Counterspell: "Ek45cBpVXvJdv1Qy", "Dispel Magic": "15Fa6q1nH27XfbR8",
  Fear: "XXUDGFELgoskdOD0", Fly: "yfbK8gZqESlaoY5t", "Gaseous Form": "2IWiZAJtOGDoKjiz",
  "Hypnotic Pattern": "6g3WLOZ2u0EbaLAd", "Magic Circle": "y8A4HfTwd93ypdEz", "Major Image": "nslx2nT3p4lNkmdp",
  "Remove Curse": "XZhdgVK3cLoxNCQl", Tongues: "gopnZvS0c2jD5FP8", "Vampiric Touch": "UfHQhA54M4323gVO",
  Banishment: "pxpb2eOB6bv4phAf", Blight: "pybg5MNc3lkerH4Y", "Dimension Door": "A4RsPuSvB9wFtz1j",
  "Hallucinatory Terrain": "sTIkQK7KuQNOyY0C"
};

const SWAP = { count: 0 };
const LEARN = { count: 1 };
/** Spells known: 2 at 3rd level, one more at each odd level from 5th and at 20th, and one swap at every level. */
const SPELLS_KNOWN = {
  3: 2, 4: SWAP, 5: LEARN, 6: SWAP, 7: LEARN, 8: SWAP, 9: LEARN, 10: SWAP, 11: LEARN, 12: SWAP, 13: LEARN, 14: SWAP,
  15: LEARN, 16: SWAP, 17: LEARN, 18: SWAP, 19: LEARN, 20: LEARN
};

const orbIcon = "icons/magic/unholy/orb-glowing-purple.webp";
const RITE_ACTIVE = "You have an active crimson rite";

/** The nine patrons: Rite Focus benefit plus the Revealed (7th) and Unsealed (15th) Arcana spells. */
const PATRONS = [
  {
    slug: "archfey", name: "The Archfey", revealed: "blur", unsealed: "slow",
    focus: `When you deal damage with a weapon that has an active crimson rite, the target is outlined in faint light until
      the end of your next turn. It can't benefit from half cover, three-quarters cover, or being invisible.`,
    automation: "the glow is put on the target when you damage it with a rite weapon.",
    effects: [effect("patron-archfey:glow", {
      name: "Rite Focus: Archfey Glow", img: "icons/magic/light/explosion-star-glow-silhouette.webp", key: "archfey-glow",
      expires: EXPIRES.sourceNextTurnEnd, description: "Can't benefit from cover or from being invisible.",
      changes: [["system.traits.ci.value", ADD, "invisible"]]
    })]
  },
  {
    slug: "celestial", name: "The Celestial", revealed: "lesser-restoration", unsealed: "revivify",
    focus: `While you have an active crimson rite, you can use a bonus action and one use of your Blood Maledict to heal a
      creature you can see within 60 feet of you. It regains hit points equal to one roll of your hemocraft die plus your
      Hemocraft modifier (minimum of +1).`,
    automation: "target the creature, then use <strong>Celestial Healing</strong>. With nobody targeted you're asked who to heal.",
    activities: [healActivity("patron-celestial:heal", {
      name: "Celestial Healing", activation: "bonus", activationCondition: RITE_ACTIVE, consume: [useMaledict()],
      target: targetCreature(), rng: range(60), formula: `${HEMO_DIE} + ${HEMO_MOD}`, ...onHunter({ needsRite: true, hemocraftDie: true })
    })]
  },
  {
    slug: "fathomless", name: "The Fathomless", revealed: "gust-of-wind", unsealed: "lightning-bolt",
    focus: `You can breathe underwater. Once per turn when you hit a creature with a weapon that has an active
      crimson rite, you can reduce its speed by 10 feet until the start of your next turn.`,
    automation: "the target is slowed the first time you hit with a rite weapon each turn.",
    effects: [effect("patron-fathomless:slow", {
      name: "Rite Focus: Fathomless Grasp", img: "icons/magic/water/wave-water-blue.webp", key: "fathomless-slow",
      expires: EXPIRES.sourceNextTurnStart, description: "Speed reduced by 10 feet."
    })]
  },
  {
    slug: "fiend", name: "The Fiend", revealed: "scorching-ray", unsealed: "fireball",
    focus: `While the Rite of the Flame is active, when you roll a 1 or 2 on a rite damage die you can reroll it and choose
      which roll to use.`,
    automation: "low Rite of the Flame dice are rerolled and the better roll is kept."
  },
  {
    slug: "genie", name: "The Genie", revealed: "phantasmal-force", unsealed: "protection-from-energy",
    focus: `While you have an active crimson rite, you can use a bonus action and one use of your Blood Maledict to gain a
      flying speed of 30 feet for a number of rounds equal to your Hemocraft modifier (minimum of 1).`,
    automation: "use <strong>Genie's Flight</strong>. It ends by itself.",
    activities: [utilityActivity("patron-genie:fly", {
      name: "Genie's Flight", activation: "bonus", activationCondition: RITE_ACTIVE, consume: [useMaledict()],
      target: targetSelf(), ...onHunter({ needsRite: true })
    })],
    effects: [effect("patron-genie:fly", {
      name: "Rite Focus: Genie's Flight", img: "icons/magic/air/wind-tornado-wall-blue.webp", key: "genie-flight",
      expires: EXPIRES.rounds, own: { rounds: "@hemocraft.rounds" }, description: "Flying speed of 30 feet.",
      changes: [["system.attributes.movement.fly", MODES.UPGRADE, "30"]]
    })]
  },
  {
    slug: "great-old-one", name: "The Great Old One", revealed: "detect-thoughts", unsealed: "haste",
    focus: `While you have an active crimson rite, when you score a critical hit against a creature, that creature and any
      creatures of your choice within 10 feet of it are frightened of you until the end of your next turn.`,
    automation: "on a critical hit you're asked which creatures near the target to frighten.",
    effects: [effect("patron-goo:fright", {
      name: "Rite Focus: Unspeakable Dread", img: "icons/magic/control/fear-fright-white.webp", key: "goo-fright",
      expires: EXPIRES.sourceNextTurnEnd, statuses: ["frightened"], description: "Frightened of the blood hunter."
    })]
  },
  {
    slug: "hexblade", name: "The Hexblade", revealed: "branding-smite", unsealed: "blink",
    focus: `While you have an active crimson rite, when you target a creature with a blood curse, your next attack that hits
      the cursed creature deals extra damage equal to your proficiency bonus.`,
    automation: "the extra damage is added to your next hit on the creature while the curse lasts.",
    effects: [effect("patron-hexblade:cursed", {
      name: "Rite Focus: Hexblade's Curse", img: "icons/skills/melee/strike-slashes-orange.webp", key: "hexblade-curse",
      expires: EXPIRES.minute, description: "The blood hunter's next hit deals extra damage equal to their proficiency bonus."
    })]
  },
  {
    slug: "undead", name: "The Undead", revealed: "blindness-deafness", unsealed: "speak-with-dead",
    focus: `While you have an active crimson rite, your appearance changes to show a touch of undeath, and when you take
      necrotic damage you can use your reaction to halve that damage.`,
    automation: "you're asked when necrotic damage is about to be dealt to you.",
    activities: [utilityActivity("patron-undead:halve", {
      name: "Halve Necrotic Damage", activation: "reaction", activationCondition: "You take necrotic damage while a crimson rite is active",
      target: targetSelf(), ...onHunter({ needsRite: true, ownPrompt: true })
    })],
    effects: [effect("patron-undead:ward", {
      name: "Rite Focus: Deathly Ward", img: "icons/magic/death/skull-energy-light-purple.webp", key: "undead-ward",
      expires: EXPIRES.sourceNextTurnStart, description: "The next necrotic damage taken is halved."
    })]
  },
  {
    slug: "undying", name: "The Undying", revealed: "silence", unsealed: "bestow-curse",
    focus: `While you have an active crimson rite, when you reduce a hostile creature that poses at least a mild threat to 0
      hit points, you regain hit points equal to one roll of your hemocraft die.`,
    automation: "the healing is rolled when you drop a hostile creature. Use <strong>Undying Vigor</strong> if you need it by hand.",
    activities: [healActivity("patron-undying:heal", {
      name: "Undying Vigor", activation: "special", activationCondition: "You reduce a hostile creature to 0 hit points with a rite active",
      target: targetSelf(), formula: HEMO_DIE, ...onHunter({ needsRite: true, hemocraftDie: true })
    })]
  }
];

const spellName = key => key.split("-").map(w => (["of", "from", "with"].includes(w) ? w : w[0].toUpperCase() + w.slice(1))).join(" ")
  .replace("Blindness Deafness", "Blindness/Deafness");

function patronFeat({ slug, name, revealed, unsealed, focus, automation, activities = [], effects = [] }) {
  const arcana = (key, label, spell, minLevel, costs, rest = {}) => castActivity(`patron-${slug}:${key}`, {
    name: label, spell: spellUuid(spell), activation: "", minLevel,
    consume: [useActivity(), ...costs], activityUses: { spent: 0, max: "1", recovery: [recovery("lr")] }, ...rest
  });
  return orderFeat(`patron-${slug}`, {
    name: `Otherworldly Patron: ${name}`,
    img: orbIcon,
    requirements: "Blood Hunter 3 (Order of the Profane Soul)",
    description: html(`
      <strong>Rite Focus.</strong> ${focus}

      <strong>Revealed Arcana (7th level).</strong> Once per long rest you can cast ${spellName(revealed)} using a pact magic
      spell slot, even if you don't know it.

      <strong>Unsealed Arcana (15th level).</strong> Once per long rest you can cast ${spellName(unsealed)} without using a
      spell slot.

      <p><em>Automation:</em> ${automation} The Arcana spells appear in your spellbook at the right level.</p>
    `),
    activities: [
      ...activities,
      arcana("revealed", "Revealed Arcana", revealed, 7, [usePactSlot()], { scales: true }),
      arcana("unsealed", "Unsealed Arcana", unsealed, 15, [])
    ],
    effects
  });
}

function profaneSoul() {
  const rune = "icons/magic/symbols/runes-star-pentagon-orange.webp";
  const feats = [
    orderFeat("ps-pact-magic", {
      name: "Pact Magic",
      img: orbIcon,
      requirements: "Blood Hunter 3 (Order of the Profane Soul)",
      description: html(`
        You augment your combat techniques with warlock spells. You know two warlock cantrips (three at 10th level) and two
        1st-level warlock spells, and learn more as you level. When you gain a level in this class you can also swap one
        warlock spell you know for another of a level you have slots for.

        You have one pact magic slot (two from 6th level). All your slots are the same level: 1st, then 2nd from 7th level,
        3rd from 13th, and 4th from 19th. You regain them when you finish a short or long rest. Your Hemocraft ability is your
        spellcasting ability.

        <p><em>Automation:</em> spells are chosen in the level-up window. The list there is the warlock list from the free
        rules; drop any other warlock spell onto the window to pick it instead.</p>`)
    }),

    orderFeat("ps-rite-focus", {
      name: "Rite Focus",
      img: "icons/magic/fire/dagger-rune-enchant-blue-gray.webp",
      requirements: "Blood Hunter 3 (Order of the Profane Soul)",
      description: html(`While you have an active crimson rite, you can use your weapon as a spellcasting focus for your warlock
        spells, and you gain the Rite Focus benefit listed on your Otherworldly Patron.`)
    }),

    orderFeat("ps-mystic-frenzy", {
      name: "Mystic Frenzy",
      img: "icons/magic/unholy/projectile-fireball-green.webp",
      requirements: "Blood Hunter 7 (Order of the Profane Soul)",
      description: html(`When you use your action to cast a cantrip, you can immediately make one weapon attack as a bonus
        action.

        <p><em>Automation:</em> after you cast a cantrip as an action on your turn you're offered the attack. You can also use
        <strong>Frenzy Attack</strong>.</p>`),
      activities: [utilityActivity("ps-mystic-frenzy:attack", {
        name: "Frenzy Attack", activation: "bonus", activationCondition: "After you use your action to cast a cantrip",
        target: targetNone()
      })]
    }),

    orderFeat("ps-brand-sapping", {
      name: "Brand of the Sapping Scar",
      img: rune,
      requirements: "Blood Hunter 11 (Order of the Profane Soul)",
      description: html(`A creature branded by you has disadvantage on saving throws against your warlock spells.

        <p><em>Automation:</em> the disadvantage is added to those saves.</p>`)
    }),

    ...PATRONS.map(patronFeat)
  ];

  const pact = { ability: [], method: "pact", prepared: 1, uses: { max: "", per: "", requireSlot: false } };
  return [subclass("order-profane-soul", {
    name: "Order of the Profane Soul",
    img: orbIcon,
    description: `Hemocraft blended with warlock pact magic.`,
    spellcasting: { progression: "profaneSoul", ability: "int", preparation: {} },
    advancement: [
      choice("ps-patron-choice", "Otherworldly Patron", { pool: PATRONS.map(p => ref(`patron-${p.slug}`)), levels: { 3: 1 } }),
      grant(3, ["ps-pact-magic", "ps-rite-focus"]),
      choice("ps-cantrips", "Warlock Cantrips", {
        type: "spell", spellLevel: "0", allowDrops: true, spell: pact, levels: { 3: 2, 10: 1 },
        pool: Object.values(WARLOCK_CANTRIPS).map(srdSpell),
        hint: "Pick from the list, or drop a warlock cantrip from another compendium here."
      }),
      choice("ps-spells", "Warlock Spells", {
        type: "spell", spellLevel: "available", allowDrops: true, spell: pact, levels: SPELLS_KNOWN,
        pool: Object.values(WARLOCK_SPELLS).map(srdSpell),
        hint: "Pick from the list, or drop a warlock spell from another compendium here. You can also swap one spell you know."
      }),
      grant(7, ["ps-mystic-frenzy"]),
      grant(11, ["ps-brand-sapping"]),
      grant(18, ["curse-soul-eater"])
    ]
  }), ...feats];
}

export default function orderDocs() {
  return [
    ["Ghostslayer", ghostslayer()],
    ["Lycan", lycan()],
    ["Mutant", mutant()],
    ["Profane Soul", profaneSoul()]
  ];
}
