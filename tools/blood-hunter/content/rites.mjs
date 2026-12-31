import { HEMO_DIE, MODES, activity, effect, feat, html, hpCost, targetNone } from "../lib/helpers.mjs";

const { ADD, OVERRIDE } = MODES;

function riteFeat(slug, { name, img, damageType, requirements = "Blood Hunter 2", level = null, description }) {
  const ench = effect(`rite-${slug}:enchant`, {
    name: `${name} (Enchantment)`,
    img,
    type: "enchantment",
    transfer: false,
    duration: { seconds: null },
    flags: {
      dnd5e: { enchantment: { riders: { effect: [], item: [] } } },
      "blood-hunter": { rite: slug, damageType }
    },
    changes: [
      ["system.properties", ADD, "mgc"],
      ["system.damage.parts", ADD, `[["${HEMO_DIE}","${damageType}"]]`],
      ["name", OVERRIDE, `{} (${name})`]
    ]
  });

  const act = activity(`rite-${slug}:activate`, "enchant", {
    name: "Activate Rite",
    activation: "bonus",
    consume: [hpCost()],
    target: targetNone(),
    extra: {
      enchant: { self: false },
      restrictions: { type: "weapon", allowMagical: true, categories: [], properties: [] },
      effects: [{ _id: ench._id, level: { min: null, max: null }, riders: { activity: [], effect: [], item: [] } }]
    }
  });

  return feat(`rite-${slug}`, {
    name,
    img,
    subtype: "crimsonRite",
    requirements,
    level,
    description: html(`${description}

      <p><em>Automation:</em> <strong>Activate Rite</strong> rolls your hemocraft die, takes it from your hit points
      and puts the rite on the weapon you're holding (you pick one if you hold more). It ends when you rest, or when you
      use <strong>End a Rite</strong> on your Crimson Rite feature.</p>`),
    activities: [act],
    effects: [ench]
  });
}

export default function riteDocs() {
  const primal = (slug, name, img, damageType) => riteFeat(slug, {
    name, img, damageType, description: `The extra damage dealt by your rite is ${damageType} damage.`
  });
  const esoteric = (slug, name, img, damageType) => riteFeat(slug, {
    name, img, damageType, level: 14, requirements: "Blood Hunter 14",
    description: `<em>Prerequisite: 14th level.</em> The extra damage dealt by your rite is ${damageType} damage.`
  });

  return [["Crimson Rites", [
    primal("flame", "Rite of the Flame", "icons/magic/fire/dagger-rune-enchant-blue-gray.webp", "fire"),
    primal("frozen", "Rite of the Frozen", "icons/magic/water/snowflake-ice-blue.webp", "cold"),
    primal("storm", "Rite of the Storm", "icons/magic/lightning/bolt-strike-blue.webp", "lightning"),
    esoteric("dead", "Rite of the Dead", "icons/magic/death/skull-flames-white-blue.webp", "necrotic"),
    esoteric("oracle", "Rite of the Oracle", "icons/magic/perception/third-eye-blue-red.webp", "psychic"),
    esoteric("roar", "Rite of the Roar", "icons/magic/sonic/explosion-shock-sound-wave.webp", "thunder"),
    riteFeat("dawn", {
      name: "Rite of the Dawn",
      img: "icons/magic/light/explosion-star-glow-silhouette.webp",
      damageType: "radiant",
      requirements: "Blood Hunter 3 (Order of the Ghostslayer)",
      level: 3,
      description: `
        <em>Order of the Ghostslayer.</em> When you activate the Rite of the Dawn, the extra damage dealt by your rite is
        radiant damage. Additionally, while that rite is active on your weapon, you gain the following benefits:

        - Your weapon sheds bright light out to a range of 20 feet.
        - You have resistance to necrotic damage.
        - When you hit an undead creature with a weapon for which the Rite of the Dawn is active, you roll an additional
          hemocraft die when determining the extra damage from the rite.

        <p>The light on your token, the resistance and the extra die against undead are added while the rite is active.</p>`
    })
  ]]];
}
