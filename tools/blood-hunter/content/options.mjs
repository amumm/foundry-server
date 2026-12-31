import {
  MODES, effect, feat, html, itemId, range, saveActivity, stats, targetCreature, targetNone, utilityActivity
} from "../lib/helpers.mjs";

const { ADD, OVERRIDE } = MODES;

export default function optionDocs() {
  const docs = [];

  const hemocraftAbility = (slug, ability, label, img) => feat(slug, {
    name: `Hemocraft: ${label}`,
    img,
    requirements: "Blood Hunter 1",
    description: html(`
      Your Hemocraft ability is ${label}. Your ${label} modifier sets your hemocraft save DC and is used by every blood
      hunter feature that uses your Hemocraft modifier. If you join the Order of the Profane Soul, it is also your
      spellcasting ability for warlock spells.
    `),
    effects: [effect(slug, {
      name: `Hemocraft: ${label}`,
      img,
      transfer: true,
      changes: [["flags.blood-hunter.hemocraftAbility", OVERRIDE, ability]]
    })]
  });
  docs.push(hemocraftAbility("hemocraft-intelligence", "int", "Intelligence", "icons/magic/symbols/runes-star-pentagon-blue.webp"));
  docs.push(hemocraftAbility("variant-hemocraft-wisdom", "wis", "Wisdom", "icons/magic/perception/third-eye-blue-red.webp"));

  docs.push(feat("fs-archery", {
    name: "Archery",
    img: "icons/skills/ranged/arrow-flying-ornate-gold.webp",
    subtype: "fightingStyle",
    requirements: "Blood Hunter 2",
    description: html(`You gain a +2 bonus to attack rolls you make with ranged weapons.

      <p><em>Automation:</em> always on.</p>`),
    effects: [effect("fs-archery", {
      name: "Archery",
      img: "icons/skills/ranged/arrow-flying-ornate-gold.webp",
      transfer: true,
      changes: [["flags.blood-hunter.archery", ADD, "1"]]
    })]
  }));

  docs.push(feat("fs-dueling", {
    name: "Dueling",
    img: "icons/skills/melee/sword-damaged-broken-orange.webp",
    subtype: "fightingStyle",
    requirements: "Blood Hunter 2",
    description: html(`
      When you are wielding a melee weapon in one hand and no other weapons, you gain a +2 bonus to damage rolls with
      that weapon.

      <p><em>Automation:</em> the bonus is added while no other weapon is marked as equipped. Two-handed weapons, such as
      a longbow, don't count, as you can't hold one at the same time.</p>
    `),
    effects: [effect("fs-dueling", {
      name: "Dueling",
      img: "icons/skills/melee/sword-damaged-broken-orange.webp",
      transfer: true,
      changes: [["flags.blood-hunter.dueling", ADD, "1"]]
    })]
  }));

  docs.push(feat("fs-great-weapon-fighting", {
    name: "Great Weapon Fighting",
    img: "icons/skills/melee/strike-sword-steel-yellow.webp",
    subtype: "fightingStyle",
    requirements: "Blood Hunter 2",
    description: html(`
      When you roll a 1 or 2 on a damage die for an attack you make with a melee weapon that you are wielding with two
      hands, you can reroll the die and must use the new roll, even if the new roll is a 1 or a 2. The weapon must have
      the two-handed or versatile property for you to gain this benefit.

      <p><em>Automation:</em> rerolls 1s and 2s on qualifying two-handed melee weapon damage.</p>
    `),
    effects: [effect("fs-gwf", {
      name: "Great Weapon Fighting",
      img: "icons/skills/melee/strike-sword-steel-yellow.webp",
      transfer: true,
      changes: [["flags.blood-hunter.greatWeaponFighting", ADD, "1"]]
    })]
  }));

  docs.push(feat("fs-two-weapon-fighting", {
    name: "Two-Weapon Fighting",
    img: "icons/skills/melee/weapons-crossed-swords-white-blue.webp",
    subtype: "fightingStyle",
    requirements: "Blood Hunter 2",
    description: html(`
      When you engage in two-weapon fighting, you can add your ability modifier to the damage of the second attack.

      <p><em>Automation:</em> after you attack with a light melee weapon, use <strong>Off-Hand Attack</strong> to make the bonus
      action attack with the other one. Your ability modifier is added to its damage.</p>
    `),
    activities: [utilityActivity("fs-twf:offhand", {
      name: "Off-Hand Attack", activation: "bonus", target: targetNone(),
      activationCondition: "After you attack with a light melee weapon that you're holding in one hand"
    })],
    effects: [effect("fs-twf", {
      name: "Two-Weapon Fighting",
      img: "icons/skills/melee/weapons-crossed-swords-white-blue.webp",
      transfer: true,
      changes: [["flags.blood-hunter.twoWeaponFighting", ADD, "1"]]
    })]
  }));

  const phantasm = effect("spell-pf:phantasm", {
    name: "Phantasmal Force",
    img: "icons/magic/control/hypnosis-mesmerism-eye.webp",
    description: "Treats the phantasm as real, and takes 1d6 psychic damage at the end of each of its turns.",
    duration: { seconds: 60 },
    changes: [["flags.midi-qol.OverTime", OVERRIDE, "turn=end,damageRoll=1d6,damageType=psychic,label=Phantasmal Force"]]
  });
  const pfAct = saveActivity("spell-pf:save", {
    name: "Cast",
    activation: "action",
    ability: "int",
    onSave: "none",
    spellSlot: true,
    target: targetCreature(),
    rng: range(60),
    effects: [phantasm._id],
    duration: { concentration: true, value: "1", units: "minute", special: "", override: false },
    extra: { save: { dc: { calculation: "spellcasting", formula: "" } } }
  });
  docs.push({
    _slug: "spell-phantasmal-force",
    _id: itemId("spell-phantasmal-force"),
    name: "Phantasmal Force",
    type: "spell",
    img: "icons/magic/control/hypnosis-mesmerism-eye.webp",
    system: {
      description: {
        value: html(`
          <em>Home summary (not in the SRD).</em> You craft an illusion in a creature's mind. One creature you can see within
          range must succeed on an Intelligence saving throw or perceive a phantasmal object, creature, or phenomenon for as
          long as you concentrate, up to 1 minute. While the phantasm could harm it, the target takes 1d6 psychic damage each
          round. The target can use its action to examine the phantasm, ending the spell with a successful Intelligence
          (Investigation) check against your spell save DC.

          <p><em>Automation:</em> the damage is dealt at the end of each of the target's turns while the effect is on it.</p>
        `),
        chat: ""
      },
      source: { custom: "Blood Hunter module (Genie patron)", book: "", page: "", license: "", rules: "2014", revision: 1 },
      identifier: "phantasmal-force",
      level: 2,
      school: "ill",
      materials: { value: "a bit of fleece", consumed: false, cost: 0, supply: 0 },
      method: "spell",
      prepared: 0,
      ability: "",
      activation: { type: "action", value: 1, condition: "" },
      duration: { value: "1", units: "minute" },
      range: { value: "60", units: "ft", special: "" },
      target: { template: { type: "", size: "", units: "ft" }, affects: { type: "creature", count: "1", choice: false } },
      uses: { spent: 0, max: "", recovery: [] },
      activities: { [pfAct._id]: pfAct },
      properties: ["vocal", "somatic", "material", "concentration"]
    },
    effects: [phantasm],
    folder: null,
    sort: 0,
    ownership: { default: 0 },
    flags: {},
    _stats: stats()
  });

  return [["Options", docs]];
}
