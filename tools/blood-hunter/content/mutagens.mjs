import { MODES, effect, feat, flagChange, html, targetNone, targetSelf, utilityActivity } from "../lib/helpers.mjs";

const { ADD, OVERRIDE, UPGRADE } = MODES;

const ORDER = "Order of the Mutant";
const adv = (...keys) => keys.map(k => flagChange(`advantage.${k}`));
const dis = (...keys) => keys.map(k => flagChange(`disadvantage.${k}`));
const resist = type => ["system.traits.dr.value", ADD, type];
const vulnerable = type => ["system.traits.dv.value", ADD, type];
const immune = condition => ["system.traits.ci.value", ADD, condition];

/**
 * A mutagen formula. The benefit and the side effect are separate effects so Strange Metabolism can suspend the side
 * effect on its own. "@mutant" numbers are fixed at the level the mutagen is consumed (scripts/mutant.js).
 */
function mutagen(slug, {
  name, img, level = 3, description, boon = [], side = [], sideText, sideDisabled = false, hour = false, scaling = null,
  activities = []
}) {
  const own = { mutagen: slug, endsOnRest: true };
  if ( scaling ) own.scaling = scaling;
  const duration = hour ? { seconds: 3600 } : {};
  return feat(`mutagen-${slug}`, {
    name,
    img,
    subtype: "mutagen",
    requirements: `Blood Hunter ${level} (${ORDER})`,
    level: level > 3 ? level : null,
    description: html(`${description}

      <p><em>Automation:</em> <strong>Consume</strong> uses one of the mutagens you concocted at your last rest.</p>`),
    activities: [
      utilityActivity(`mutagen-${slug}:consume`, { name: "Consume", activation: "bonus", target: targetSelf() }),
      ...activities
    ],
    effects: [
      effect(`mutagen-${slug}`, {
        name: `Mutagen: ${name}`, img, key: "mutagen-boon", own, duration, changes: boon,
        description: "Lasts until you finish a short or long rest, or flush the mutagen from your system."
      }),
      effect(`mutagen-${slug}:side`, {
        name: `${name}: Side Effect`, img: "icons/magic/death/skull-poison-green.webp", key: "mutagen-side", own, duration,
        changes: side, description: sideText, disabled: sideDisabled
      })
    ]
  });
}

const boost = (ability, label) => ({
  text: `Your ${label} score increases by 3, as does your maximum for that score. The increase is 4 if you consume this
    mutagen at 11th level or higher, and 5 at 18th level or higher.`,
  changes: [
    [`system.abilities.${ability}.value`, ADD, "@mutant.boost"],
    [`system.abilities.${ability}.max`, ADD, "@mutant.boost"]
  ]
});

export default function mutagenDocs() {
  const dex = boost("dex", "Dexterity");
  const str = boost("str", "Strength");
  const int = boost("int", "Intelligence");

  const docs = [
    mutagen("aether", {
      name: "Aether", level: 11, img: "icons/magic/air/wind-tornado-wall-blue.webp", hour: true,
      description: `You have a flying speed of 20 feet for 1 hour. However, you have disadvantage on Strength checks and
        Dexterity checks during this time.`,
      boon: [["system.attributes.movement.fly", UPGRADE, "20"]],
      side: dis("check.str", "check.dex"), sideText: "Disadvantage on Strength and Dexterity checks."
    }),
    mutagen("alluring", {
      name: "Alluring", img: "icons/magic/control/mouth-smile-deception-purple.webp",
      description: `Your skin and voice become malleable, allowing you to enhance your appearance and presence. You have
        advantage on Charisma checks. However, you have disadvantage on initiative rolls.`,
      boon: adv("check.cha"),
      side: [["system.attributes.init.roll.mode", ADD, "-1"]], sideText: "Disadvantage on initiative rolls."
    }),
    mutagen("celerity", {
      name: "Celerity", img: "icons/magic/movement/trail-streak-zigzag-teal.webp",
      description: `${dex.text} However, you have disadvantage on Wisdom saving throws.`,
      boon: dex.changes, side: dis("save.wis"), sideText: "Disadvantage on Wisdom saving throws."
    }),
    mutagen("conversant", {
      name: "Conversant", img: "icons/magic/symbols/runes-star-pentagon-blue.webp",
      description: `You have advantage on Intelligence checks. However, you have disadvantage on Wisdom checks.`,
      boon: adv("check.int"), side: dis("check.wis"), sideText: "Disadvantage on Wisdom checks."
    }),
    mutagen("cruelty", {
      name: "Cruelty", level: 11, img: "icons/skills/melee/strike-slashes-orange.webp",
      description: `When you use the Attack action, you can make one additional weapon attack as a bonus action. However, you
        have disadvantage on Intelligence, Wisdom, and Charisma saving throws.

        Use <strong>Cruelty Attack</strong> for the bonus attack.`,
      boon: [["flags.blood-hunter.mutagenCruelty", OVERRIDE, "1"]],
      side: dis("save.int", "save.wis", "save.cha"),
      sideText: "Disadvantage on Intelligence, Wisdom and Charisma saving throws.",
      activities: [utilityActivity("mutagen-cruelty:attack", {
        name: "Cruelty Attack", activation: "bonus", activationCondition: "After you use the Attack action", target: targetNone()
      })]
    }),
    mutagen("deftness", {
      name: "Deftness", img: "icons/magic/movement/trail-streak-zigzag-yellow.webp",
      description: `You have advantage on Dexterity checks. However, you have disadvantage on Wisdom checks.`,
      boon: adv("check.dex"), side: dis("check.wis"), sideText: "Disadvantage on Wisdom checks."
    }),
    mutagen("embers", {
      name: "Embers", img: "icons/magic/fire/flame-burning-hand-orange.webp",
      description: `You have resistance to fire damage and vulnerability to cold damage.`,
      boon: [resist("fire")], side: [vulnerable("cold")], sideText: "Vulnerability to cold damage."
    }),
    mutagen("gelid", {
      name: "Gelid", img: "icons/magic/water/snowflake-ice-blue.webp",
      description: `You have resistance to cold damage and vulnerability to fire damage.`,
      boon: [resist("cold")], side: [vulnerable("fire")], sideText: "Vulnerability to fire damage."
    }),
    mutagen("impermeable", {
      name: "Impermeable", img: "icons/magic/defensive/shield-barrier-deflect-teal.webp",
      description: `You have resistance to piercing damage and vulnerability to slashing damage.`,
      boon: [resist("piercing")], side: [vulnerable("slashing")], sideText: "Vulnerability to slashing damage."
    }),
    mutagen("mobility", {
      name: "Mobility", img: "icons/magic/movement/abstract-ribbons-red-orange.webp",
      description: `You have immunity to the grappled and restrained conditions. However, you have disadvantage on Strength
        checks. At 11th level, you are also immune to the paralyzed condition.`,
      boon: [immune("grappled"), immune("restrained")],
      scaling: { 11: [["system.traits.ci.value", ADD, "paralyzed"]] },
      side: dis("check.str"), sideText: "Disadvantage on Strength checks."
    }),
    mutagen("nighteye", {
      name: "Nighteye", img: "icons/magic/perception/eye-slit-orange.webp",
      description: `You have darkvision out to a range of 60 feet. If you already have darkvision, its range increases by 60
        feet. However, you have disadvantage on attack rolls and on Wisdom (Perception) checks that rely on sight when you,
        the target of your attack, or whatever you are trying to perceive is in direct sunlight.

        Use <strong>In or Out of Sunlight</strong> to switch the side effect on and off.`,
      boon: [["system.attributes.senses.darkvision", ADD, "60"]],
      side: dis("attack.all", "skill.prc"), sideDisabled: true,
      sideText: "In direct sunlight: disadvantage on attack rolls and on sight-based Perception checks.",
      activities: [utilityActivity("mutagen-nighteye:sunlight", {
        name: "In or Out of Sunlight", activation: "special", target: targetNone()
      })]
    }),
    mutagen("percipient", {
      name: "Percipient", img: "icons/magic/perception/third-eye-blue-red.webp",
      description: `You have advantage on Wisdom checks. However, you have disadvantage on Charisma checks.`,
      boon: adv("check.wis"), side: dis("check.cha"), sideText: "Disadvantage on Charisma checks."
    }),
    mutagen("potency", {
      name: "Potency", img: "icons/magic/control/buff-strength-muscle-damage-orange.webp",
      description: `${str.text} However, you have disadvantage on Dexterity saving throws.`,
      boon: str.changes, side: dis("save.dex"), sideText: "Disadvantage on Dexterity saving throws."
    }),
    mutagen("precision", {
      name: "Precision", level: 11, img: "icons/skills/ranged/target-bullseye-arrow-green.webp",
      description: `Your weapon attacks score a critical hit on a roll of 19 or 20. However, you have disadvantage on Strength
        saving throws.`,
      boon: [["flags.dnd5e.weaponCriticalThreshold", OVERRIDE, "19"]],
      side: dis("save.str"), sideText: "Disadvantage on Strength saving throws."
    }),
    mutagen("rapidity", {
      name: "Rapidity", img: "icons/magic/movement/trail-streak-zigzag-yellow.webp",
      description: `Your speed increases by 10 feet. However, you have disadvantage on Intelligence checks. At 15th level, your
        speed increases by an additional 5 feet.`,
      boon: [["system.attributes.movement.walk", ADD, "@mutant.speed"]],
      side: dis("check.int"), sideText: "Disadvantage on Intelligence checks."
    }),
    mutagen("reconstruction", {
      name: "Reconstruction", level: 7, img: "icons/magic/life/cross-worn-green.webp", hour: true,
      description: `For 1 hour, at the start of each of your turns when you have at least 1 hit point but fewer hit points than
        half your hit point maximum, you regain hit points equal to your proficiency bonus. However, your speed is reduced by
        10 feet during this time.`,
      boon: [["flags.blood-hunter.mutagenReconstruction", OVERRIDE, "1"]],
      side: [["system.attributes.movement.walk", ADD, "-10"]], sideText: "Speed reduced by 10 feet."
    }),
    mutagen("sagacity", {
      name: "Sagacity", img: "icons/magic/symbols/runes-star-pentagon-blue.webp",
      description: `${int.text} However, you have disadvantage on Charisma saving throws.`,
      boon: int.changes, side: dis("save.cha"), sideText: "Disadvantage on Charisma saving throws."
    }),
    mutagen("shielded", {
      name: "Shielded", img: "icons/magic/defensive/shield-barrier-blue.webp",
      description: `You have resistance to slashing damage, and you have vulnerability to bludgeoning damage.`,
      boon: [resist("slashing")], side: [vulnerable("bludgeoning")], sideText: "Vulnerability to bludgeoning damage."
    }),
    mutagen("unbreakable", {
      name: "Unbreakable", img: "icons/magic/defensive/shield-barrier-glowing-triangle-orange.webp",
      description: `You have resistance to bludgeoning damage, and you have vulnerability to piercing damage.`,
      boon: [resist("bludgeoning")], side: [vulnerable("piercing")], sideText: "Vulnerability to piercing damage."
    }),
    mutagen("vermillion", {
      name: "Vermillion", img: "icons/magic/unholy/orb-swirling-teal.webp",
      description: `You gain an additional use of your Blood Maledict feature. However, you have disadvantage on death saving
        throws.`,
      boon: [["flags.blood-hunter.maledictBonus", ADD, "1"]],
      side: dis("deathSave"), sideText: "Disadvantage on death saving throws."
    })
  ];

  return [["Mutagens", docs]];
}
