/**
 * Attack, save and check rolls: labeled bonuses, unarmed strikes with Strength or Dexterity, and the checks that some
 * features give advantage on.
 */
import {
  MODULE_ID, afterUse, attackWith, bhFlag, choose, hasFeature, hemocraft, isBH, sayLine, escape
} from "./core.js";
import { lycanData } from "./data.js";

const RANGED_TYPES = ["simpleR", "martialR"];

/** Evaluate a deterministic formula to a number, or null when it can't be. */
function evalFormula(formula, rollData = {}) {
  if ( (formula === null) || (formula === undefined) || (formula === "") ) return 0;
  if ( typeof formula === "number" ) return formula;
  try {
    const cleaned = String(formula).trim().replace(/^\+\s*/, "");
    if ( !cleaned ) return 0;
    const roll = new Roll(cleaned, rollData);
    if ( !roll.isDeterministic ) return null;
    return roll.evaluateSync().total;
  } catch(err) {
    return null;
  }
}

/* -------------------------------------------- */
/*  Labeled attack roll bonuses                 */
/* -------------------------------------------- */

export function wrapAttackData() {
  libWrapper.register(MODULE_ID, "dnd5e.dataModels.activity.AttackActivityData.prototype.getAttackData", function(wrapped, ...args) {
    const result = wrapped(...args);
    try {
      labelAttackParts(this, result, args[0] ?? {});
    } catch(err) {
      console.warn(`${MODULE_ID} | Could not label attack bonuses`, err);
    }
    return result;
  }, "WRAPPER");
}

const isPlainNumber = v => (typeof v === "number") || /^\s*[+-]?\s*\d+(\.\d+)?\s*$/.test(String(v ?? ""));
const cleanLabel = text => String(text).replace(/[[\]{}]/g, "").trim();

/**
 * Rewrite "1d20 + @mod + @prof + @actorBonus" as "1d20 + 4[STR] + 3[Proficiency] + 2[Archery]" and add the module's
 * own bonuses as labeled terms.
 */
function labelAttackParts(activity, { parts, data }, { attackMode } = {}) {
  const actor = activity.actor;
  if ( !isBH(actor) || !Array.isArray(parts) || !data ) return;

  const abilityKey = activity.ability ?? activity.attack?.ability;
  const abilityLabel = CONFIG.DND5E.abilities?.[abilityKey]?.abbreviation?.toUpperCase() ?? "Ability";
  const labels = {
    mod: abilityLabel, prof: "Proficiency", bonus: "Attack bonus",
    weaponMagic: "Magic weapon", ammoMagic: "Magic ammunition", toHit: "Attack bonus"
  };

  for ( let i = 0; i < parts.length; i++ ) {
    const match = /^@(\w+)$/.exec(parts[i]);
    if ( !match ) continue;
    const key = match[1];
    if ( key === "actorBonus" ) {
      const split = splitActorAttackBonus(activity, data, attackMode);
      if ( split ) parts.splice(i, 1, ...split);
      continue;
    }
    if ( !(key in labels) ) continue;
    if ( (key === "prof") || isPlainNumber(data[key]) ) parts[i] = `@${key}[${labels[key]}]`;
  }

  // Archery is for ranged weapons, not melee weapons that are thrown
  if ( bhFlag(actor, "archery") && RANGED_TYPES.includes(activity.item?.system?.type?.value) ) {
    data.bhArchery = 2;
    parts.push("@bhArchery[Archery]");
  }

  // Improved Predatory Strikes
  const unarmed = (activity.attack?.type?.classification === "unarmed")
    || (activity.item?.system?.identifier === "ly-predatory-strikes");
  const ly = data.lycan ?? lycanData(actor);
  if ( unarmed && ly.hybrid && (ly.predatoryBonus > 0) && hasFeature(actor, "ly-stalkers-prowess") ) {
    data.bhPredatory = ly.predatoryBonus;
    parts.push("@bhPredatory[Improved Predatory Strikes]");
  }
}

/** Split the actor's global attack bonus into one labeled term per active effect. */
function splitActorAttackBonus(activity, data, attackMode) {
  const actor = activity.actor;
  const total = evalFormula(data.actorBonus, data);
  if ( total === null ) return null;
  const type = activity.getActionType?.(attackMode) ?? activity.actionType;
  const key = `system.bonuses.${type}.attack`;
  const contributions = [];
  let ok = true;
  for ( const effect of actor.appliedEffects ?? [] ) {
    for ( const c of effect.changes ?? [] ) {
      if ( c.key !== key ) continue;
      const value = evalFormula(c.value, data);
      if ( (c.mode !== CONST.ACTIVE_EFFECT_MODES.ADD) || (value === null) ) ok = false;
      else if ( value ) contributions.push({ label: cleanLabel(effect.name), value });
    }
  }
  const sum = contributions.reduce((acc, c) => acc + c.value, 0);
  if ( !ok || !contributions.length || (sum !== total) ) {
    if ( !total ) return null;
    data.bhActorBonus = total;
    return ["@bhActorBonus[Other bonuses]"];
  }
  return contributions.map((c, i) => {
    data[`bhAttack${i}`] = c.value;
    return `@bhAttack${i}[${c.label}]`;
  });
}

/* -------------------------------------------- */
/*  Unarmed strikes: Strength or Dexterity      */
/* -------------------------------------------- */

function isUnarmedAttack(activity) {
  const item = activity?.item;
  return (activity?.attack?.type?.classification === "unarmed")
    || ["unarmed-strike", "ly-predatory-strikes"].includes(item?.system?.identifier)
    || ((item?.system?.type?.value === "natural") && /unarmed/i.test(item?.name ?? ""));
}

/** Let a Blood Hunter's unarmed strikes use the higher of Strength or Dexterity, like a finesse weapon. */
export function wrapUnarmedAbilities() {
  libWrapper.register(MODULE_ID, "dnd5e.dataModels.activity.AttackActivityData.prototype.availableAbilities", function(wrapped, ...args) {
    const abilities = wrapped(...args);
    if ( !isBH(this.actor) || !isUnarmedAttack(this) || (this.attack?.type?.value !== "melee") ) return abilities;
    return new Set([...(abilities ?? []), "str", "dex"]);
  }, "WRAPPER");
}

/* -------------------------------------------- */
/*  Dark Augmentation on saving throws          */
/* -------------------------------------------- */

Hooks.on("dnd5e.preRollSavingThrowV2", (config) => {
  try {
    const actor = config.subject;
    const ability = config.ability;
    if ( !isBH(actor) || !["str", "dex", "con"].includes(ability) || !hasFeature(actor, "dark-augmentation") ) return;
    const roll = config.rolls?.[0];
    if ( !roll?.parts ) return;
    roll.data ??= {};
    const amount = Math.max(1, hemocraft(actor).mod);
    const key = `${ability}SaveBonus`;
    const index = roll.parts.indexOf(`@${key}`);
    roll.data.bhDarkAug = amount;
    if ( index < 0 ) {
      // The effect isn't applying (an older copy of the feature); add the bonus here so it is never lost.
      roll.parts.push("@bhDarkAug[Dark Augmentation]");
      return;
    }
    const total = evalFormula(roll.data[key], roll.data);
    if ( total === null ) return;
    const replacement = ["@bhDarkAug[Dark Augmentation]"];
    if ( total !== amount ) {
      roll.data.bhSaveOther = total - amount;
      replacement.push("@bhSaveOther[Save bonus]");
    }
    roll.parts.splice(index, 1, ...replacement);
  } catch(err) {
    console.warn(`${MODULE_ID} | Could not label Dark Augmentation`, err);
  }
});

/* -------------------------------------------- */
/*  Two-Weapon Fighting                         */
/* -------------------------------------------- */

afterUse(async ({ actor, activity }) => {
  if ( !isBH(actor) || (activity?.item?.system.identifier !== "fs-two-weapon-fighting") ) return;
  // Not awaited: the attack has a card of its own
  attackWith(actor, activity.name, { mode: "offhand" });
});

/* -------------------------------------------- */
/*  Checks made with advantage                  */
/* -------------------------------------------- */

/** Skills that recall information, for Hunter's Bane. */
const LORE = ["arc", "his", "inv", "nat", "rel"];

const CHECKS = {
  track: { title: "Hunter's Bane", text: "tracks fey, fiends or undead", skill: "sur" },
  psychometry: { title: "Grim Psychometry", text: "reads the dark history of an object or place", skill: "his" },
  senses: { title: "Heightened Senses", text: "listens and catches the scent", skill: "prc" },
  lore: { title: "Hunter's Bane", text: "recalls what they know of fey, fiends or undead" }
};

afterUse(async workflow => {
  const check = CHECKS[bhFlag(workflow.activity, "roll")];
  const actor = workflow.actor;
  if ( !check || !isBH(actor) ) return;
  let { skill } = check;
  if ( !skill ) {
    skill = await choose(check.title, "<p>Which check are you making?</p>", [
      ...LORE.map(s => ({ value: s, label: CONFIG.DND5E.skills[s]?.label ?? s })), { value: "int", label: "Plain Intelligence" }
    ]);
    if ( !skill ) return;
  }
  await sayLine(actor, check.title, `${escape(actor.name)} ${check.text}, with advantage.`);
  const roll = { bloodHunterMode: "advantage" };
  if ( skill === "int" ) await actor.rollAbilityCheck({ ability: "int", ...roll }, { configure: false });
  else await actor.rollSkill({ skill, ...roll }, { configure: false });
});
