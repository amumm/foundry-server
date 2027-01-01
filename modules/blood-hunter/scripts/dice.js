/**
 * Hemocraft dice: the hit point cost, Sanguine Mastery's reroll, and the extra damage a blood hunter's weapons deal.
 */
import {
  MODULE_ID, afterUse, asPlayerOf, beforeUse, bhFlag, confirm, creatureType, damageRolled, escape, feature, guarded,
  hasActiveRite, hasFeature, hemocraft, hitPointRows, hitPoints, imageOf, isBH, note, ownEffects, reactionTimeout, remote, report,
  riteOn, sayCard, sayLine, struck, turnKey, updateEffect
} from "./core.js";
import { isHybrid, lycanData } from "./data.js";
import { drawCard } from "./receipt.js";

/* -------------------------------------------- */
/*  Dice in chat                                */
/* -------------------------------------------- */

/** A line with a hemocraft die, or with both when it was rerolled. The one that doesn't count is crossed out. */
function dieRow(faces, value, { again = null, wantHigh = true } = {}) {
  const better = (again !== null) && (wantHigh ? (again > value) : (again < value));
  const results = [{ result: value, active: !better }, ...(again === null ? [] : [{ result: again, active: better }])];
  return { label: "Hemocraft die", note: `1d${faces}`, die: { faces, results } };
}

/** Show a roll to everyone. Resolves to the message and what is on its card. */
async function postRoll(actor, roll, card) {
  card = { img: imageOf(actor, card.title), ...card };
  const message = await roll.toMessage({ speaker: ChatMessage.getSpeaker({ actor }), content: drawCard(card) },
    { rollMode: CONST.DICE_ROLL_MODES.PUBLIC });
  return { message, card };
}

/** Change what is on a roll's card. */
const redraw = ({ message, card }, changes) => message?.update({ content: drawCard({ ...card, ...changes }) })
  .catch(err => report("Changing a roll's card failed", err));

/* -------------------------------------------- */
/*  Sanguine Mastery                            */
/* -------------------------------------------- */

/** Sanguine Mastery works once per turn. Outside combat there are no turns to count. */
function canReroll(actor) {
  if ( !hasFeature(actor, "sanguine-mastery") ) return false;
  const key = turnKey();
  return !key || (bhFlag(actor, "sanguineTurn") !== key);
}

remote("offerReroll", async (actorUuid, title, content) => {
  const actor = fromUuidSync(actorUuid);
  const yes = await confirm("Sanguine Mastery", `<p><strong>${escape(title)}:</strong> ${content}</p><p>Reroll it and use either
    roll? You can do this once per turn.</p>`, { yes: "Reroll", no: "Keep it", timeout: reactionTimeout() });
  if ( yes && turnKey() ) await actor.setFlag(MODULE_ID, "sanguineTurn", turnKey());
  return yes;
});

/** Offer the once-per-turn reroll when it is likely to help. Resolves to the new number and its message, or null. */
async function offerReroll(actor, { title, value, faces, wantHigh }) {
  const poor = wantHigh ? (value <= faces / 2) : (value > faces / 2);
  if ( !poor || !canReroll(actor) ) return null;
  if ( !(await asPlayerOf(actor, "offerReroll", actor.uuid, title, `your hemocraft die came up ${value} on a d${faces}.`)) ) return null;
  const roll = await new Roll(`1d${faces}`).evaluate();
  return { number: roll.total, ...await postRoll(actor, roll, {
    title: "Sanguine Mastery", subtitle: title, total: (wantHigh ? Math.max : Math.min)(value, roll.total),
    rows: [dieRow(faces, value, { again: roll.total, wantHigh })]
  }) };
}

/** The same, for a die that is shown elsewhere. Resolves to the new number, or null. */
export const sanguineReroll = async (actor, roll) => (await offerReroll(actor, roll))?.number ?? null;

/**
 * Roll one hemocraft die in chat for something other than weapon damage. Resolves to the number to use.
 * @param {Actor} actor
 * @param {string} title
 * @param {object} [options]
 * @param {string} [options.subtitle]
 * @param {string} [options.img]
 * @param {boolean} [options.wantHigh]
 * @param {(n: number) => string} [options.remark]        What the number means, as HTML.
 * @param {(n: number) => Promise<object[]>} [options.use]  Does what the die is for. Resolves to lines for the card.
 */
export async function rollHemocraftDie(actor, title, { subtitle, img, wantHigh = true, remark = () => "", use = () => [] } = {}) {
  const { die, faces } = hemocraft(actor);
  const roll = await new Roll(die).evaluate();
  const first = await postRoll(actor, roll, {
    title, subtitle, total: roll.total, rows: [dieRow(faces, roll.total)], ...(img ? { img } : {})
  });
  const again = await offerReroll(actor, { title, value: roll.total, faces, wantHigh });
  if ( again ) await redraw(first, { total: "", notes: ["Rerolled with Sanguine Mastery."] });
  // What came of it goes on the last of the two, now that the number is final
  const { card } = again ?? first;
  const rows = await use(card.total);
  await redraw(again ?? first, { rows: [...card.rows, ...rows], notes: [remark(card.total)] });
  return card.total;
}

/* -------------------------------------------- */
/*  Hemocraft cost                              */
/* -------------------------------------------- */

const HP_TARGET = "attributes.hp.value";
const COST_KEY = "bloodHunterCost";
const isCost = target => (target.type === "attribute") && (target.target === HP_TARGET);
const costTargets = activity => (activity.consumption?.targets ?? []).filter(isCost);

beforeUse(async (activity, { config, dialog }) => {
  const actor = activity.actor;
  if ( !isBH(actor) || !costTargets(activity).length ) return;
  const hp = actor.system.attributes.hp;
  const { faces } = hemocraft(actor);
  if ( hp.value > faces ) return;
  const left = hp.value + (hp.temp ?? 0);
  if ( (left <= faces) && !(await confirm(activity.item.name, `<p>This costs one roll of a d${faces} in hit points and you
    have ${left} left. It could drop you to 0. Go ahead?</p>`, { yes: "Go ahead", no: "Cancel" })) ) return false;
  // Settled here, because Midi-QOL opens a window about hit points when the die could cost more than there are
  if ( (dialog?.configure === true) && (activity.midiProperties?.forceConsumeDialog !== "always") ) dialog.configure = false;
  const targets = [...activity.consumption.targets];
  if ( !config || (config.consume === false) || config.consume?.resources ) return;
  config.consume = {
    ...(typeof config.consume === "object" ? config.consume : {}),
    resources: [...targets.keys()].filter(i => !isCost(targets[i]))
  };
  config[COST_KEY] = targets.filter(isCost).length;
});

/** Which of an activity's costs a use will spend, as indexes. */
function chosenCosts(activity, usageConfig) {
  const all = Array.from((activity.consumption?.targets ?? []).keys());
  if ( (usageConfig.consume === true) || (usageConfig.consume === undefined) ) {
    usageConfig.consume = { action: true, resources: true, spellSlot: true };
  }
  const chosen = usageConfig.consume.resources;
  return (chosen === true) ? all : (chosen ? Array.from(chosen) : []);
}

/**
 * Take hit point costs (rites, amplified curses) out of dnd5e's silent consumption and roll them ourselves, so the
 * hemocraft die always rolls publicly in chat.
 */
Hooks.on("dnd5e.preActivityConsumption", (activity, usageConfig) => {
  if ( !isBH(activity?.actor) || (usageConfig.consume === false) || !costTargets(activity).length ) return;
  const targets = activity.consumption.targets;
  const chosen = chosenCosts(activity, usageConfig);
  usageConfig.consume.resources = chosen.filter(i => !isCost(targets[i]));
  usageConfig[COST_KEY] ||= chosen.filter(i => isCost(targets[i])).length;
});

Hooks.on("dnd5e.postActivityConsumption", (activity, usageConfig) => {
  const count = usageConfig[COST_KEY];
  if ( !count ) return;
  delete usageConfig[COST_KEY];
  payHemocraft(activity).catch(err => report("Hemocraft cost failed", err));
});

/** Damage that nothing reduces. Temporary hit points still go first, and concentration is still tested. */
const UNREDUCED = { ignore: true, midi: { noCalc: true } };

async function payHemocraft(activity) {
  const { actor, item } = activity;
  await rollHemocraftDie(actor, "Hemocraft Penalty", {
    subtitle: item.name, img: item.img, wantHigh: false,
    remark: () => "Necrotic damage that can't be reduced.",
    use: async total => {
      const before = hitPoints(actor);
      await actor.applyDamage([{ value: total, type: "necrotic" }], UNREDUCED);
      return hitPointRows(actor, before);
    }
  });
}

/* -------------------------------------------- */
/*  Great Weapon Fighting                       */
/* -------------------------------------------- */

Hooks.on("dnd5e.preRollDamageV2", config => {
  const activity = config.subject;
  const item = activity?.item;
  if ( !bhFlag(activity?.actor, "greatWeaponFighting") || (item?.type !== "weapon") || (activity.actionType !== "mwak") ) return;
  const mode = config.attackMode ?? config.rolls?.[0]?.options?.attackMode ?? "";
  const twoHanded = (mode === "twoHanded") || (!mode && item.system.properties?.has("two"));
  // Only the weapon's own dice, which are the first roll. Rites and other extra damage come after it.
  const weapon = config.rolls?.[0];
  if ( twoHanded && weapon?.parts ) weapon.parts = weapon.parts.map(p => String(p).replace(/\b(\d+)d(\d+)\b(?!r)/g, "$1d$2r<3"));
});

/* -------------------------------------------- */
/*  Extra weapon damage                         */
/* -------------------------------------------- */

const MELEE_TYPES = ["simpleM", "martialM"];
const attackModeOf = workflow => workflow.attackMode ?? workflow.attackRoll?.options?.attackMode ?? "";

/** Whether Dueling applies: a melee weapon in one hand and no other weapon. One that takes two hands must be on the back. */
function isDueling(actor, item, mode) {
  if ( !MELEE_TYPES.includes(item.system.type?.value) || item.system.properties?.has("two") || (mode === "twoHanded") ) return false;
  return !actor.items.some(i => (i.type === "weapon") && (i.id !== item.id) && i.system.equipped
    && !i.system.properties?.has("two")
    && ["simpleM", "martialM", "simpleR", "martialR", "improv"].includes(i.system.type?.value));
}

/** Midi-QOL calls this for every damage roll a blood hunter makes, through Hunter's Bane. */
export async function damageBonus({ actor, item, workflow }) {
  if ( !isBH(actor) || !workflow?.activity ) return [];
  const rolls = [];
  // The label goes in the formula as well, because that is what the chat card shows
  const add = (formula, flavor, type, options = {}) => rolls.push(new CONFIG.Dice.DamageRoll(`${formula}[${flavor}]`, {}, {
    type: type ?? workflow.damageRolls?.[0]?.options?.type,
    // Magical or silvered, as the weapon is
    properties: [...(workflow.damageRolls?.[0]?.options?.properties ?? [])],
    flavor,
    isCritical: !!workflow.isCritical,
    critical: {
      multiplyNumeric: game.settings.get("dnd5e", "criticalDamageModifiers"),
      powerfulCritical: game.settings.get("dnd5e", "criticalDamageMaxDice")
    },
    ...options
  }));

  const target = struck(workflow)[0]?.actor;
  const isWeapon = item?.type === "weapon";
  const mode = attackModeOf(workflow);
  // A thrown melee weapon makes a ranged attack
  const type = workflow.activity.getActionType?.(mode) ?? workflow.activity.actionType;
  const rite = isWeapon && workflow.activity.attack ? riteOn(item) : null;

  if ( rite ) {
    const { die } = hemocraft(actor);
    const extra = flavor => add(die, flavor, bhFlag(rite, "damageType"), { [MODULE_ID]: { hemocraftDie: true } });
    if ( (bhFlag(rite, "rite") === "dawn") && (creatureType(target) === "undead") ) extra("Rite of the Dawn (undead)");
    if ( bhFlag(actor, "sundering") ) extra("Brand of Sundering");
    if ( ownEffects(target, "curse-marked", actor).length ) extra("Blood Curse of the Marked");
  }

  if ( target && workflow.activity.attack ) {
    const [hex] = ownEffects(target, "hexblade-curse", actor).filter(e => !bhFlag(e, "used"));
    if ( hex && hasActiveRite(actor) ) {
      add(actor.system.attributes.prof ?? 2, "Hexblade's Curse");
      note(workflow, { hexUsed: hex.uuid });
    }
  }

  if ( isHybrid(actor) && (type === "mwak") ) add(lycanData(actor).feralMight, "Feral Might");
  if ( isWeapon && bhFlag(actor, "dueling") && isDueling(actor, item, mode) ) add(2, "Dueling");
  if ( isWeapon && bhFlag(actor, "twoWeaponFighting") && mode.endsWith("offhand") ) {
    const mod = actor.system.abilities?.[workflow.activity.ability ?? item.system.abilityMod ?? "str"]?.mod ?? 0;
    if ( mod > 0 ) add(mod, "Two-Weapon Fighting");
  }
  return rolls;
}

afterUse(async workflow => {
  const used = workflow.workflowOptions?.bloodHunter?.hexUsed;
  const effect = used ? fromUuidSync(used) : null;
  if ( effect ) await updateEffect(effect, { disabled: true, [`flags.${MODULE_ID}.used`]: true });
});

/* -------------------------------------------- */
/*  Rerolling rite dice                         */
/* -------------------------------------------- */

/** Dice of one size that count in some rolls. */
const activeDice = (rolls, faces) => rolls.flatMap(roll => roll.dice.filter(d => d.faces === faces)
  .flatMap(term => term.results.filter(r => r.active).map(result => ({ roll, term, result }))));

/** Every hemocraft die in a weapon's damage, so it can be rerolled in place. */
function hemocraftDice(workflow, rite, faces) {
  const type = bhFlag(rite, "damageType");
  const weaponRolls = (workflow.damageRolls ?? []).slice(1).filter(r => r.options?.type === type);
  const bonusRolls = (workflow.bonusDamageRolls ?? []).filter(r => r.options?.[MODULE_ID]?.hemocraftDie);
  return activeDice([...weaponRolls.slice(-1), ...bonusRolls], faces);
}

/** Replace a die with a second roll, keeping whichever is higher, and show both in the roll's tooltip. */
function useReroll({ roll, term, result }, number) {
  const better = number > result.result;
  if ( better ) Object.assign(result, { active: false, rerolled: true });
  term.results.push(better ? { result: number, active: true } : { result: number, active: false, discarded: true });
  roll._total = roll._evaluateTotal();
}

/** Healing that a feature rolls hemocraft dice for. */
Hooks.on("midi-qol.DamageRollComplete", guarded("Healing dice", async workflow => {
  const { actor, activity } = workflow;
  if ( !isBH(actor) || !bhFlag(activity, "hemocraftDie") || !workflow.damageRolls?.length ) return;
  const { faces } = hemocraft(actor);
  const [die] = activeDice(workflow.damageRolls, faces);
  const again = die ? await sanguineReroll(actor, { title: activity.name, value: die.result.result, faces, wantHigh: true }) : null;
  if ( again === null ) return;
  useReroll(die, again);
  await workflow.setDamageRolls(workflow.damageRolls);
}));

Hooks.on("midi-qol.DamageRollComplete", guarded("Rite dice", async workflow => {
  const actor = workflow.actor;
  const rite = isBH(actor) && workflow.activity?.attack && (workflow.item?.type === "weapon") ? riteOn(workflow.item) : null;
  if ( !rite || !workflow.damageRolls?.length ) return;
  // Damage can be set to roll after a miss as well
  if ( workflow.targets?.size && !struck(workflow).length ) return;
  const { faces } = hemocraft(actor);
  const dice = hemocraftDice(workflow, rite, faces);
  if ( !dice.length ) return;
  const rows = [];

  if ( (bhFlag(rite, "rite") === "flame") && hasFeature(actor, "patron-fiend") ) {
    for ( const die of dice.filter(d => d.result.result <= 2) ) {
      const old = die.result.result;
      const { total } = await new Roll(`1d${faces}`).evaluate();
      useReroll(die, total);
      rows.push(dieRow(faces, old, { again: total }));
    }
  }

  const live = hemocraftDice(workflow, rite, faces);
  const worst = live.reduce((low, d) => (!low || (d.result.result < low.result.result) ? d : low), null);
  const again = worst ? await sanguineReroll(actor, {
    title: "Crimson Rite damage", value: worst.result.result, faces, wantHigh: true
  }) : null;
  if ( again !== null ) useReroll(worst, again);

  if ( !rows.length && (again === null) ) return;
  await workflow.setDamageRolls(workflow.damageRolls);
  if ( workflow.bonusDamageRolls?.length ) await workflow.setBonusDamageRolls(workflow.bonusDamageRolls);
  if ( rows.length ) await sayCard(actor, {
    title: "Rite Focus: The Fiend", subtitle: "A 1 or 2 on a hemocraft die is rerolled", img: feature(actor, "patron-fiend").img, rows
  });
}));

/* -------------------------------------------- */
/*  Critical hits                               */
/* -------------------------------------------- */

afterUse(async workflow => {
  const actor = workflow.actor;
  if ( !isBH(actor) || !workflow.isCritical || !riteOn(workflow.item) || !struck(workflow).length ) return;
  if ( !hasFeature(actor, "sanguine-mastery") || !damageRolled(workflow) ) return;
  const maledict = feature(actor, "blood-maledict");
  const { spent: used, max } = maledict?.system.uses ?? {};
  // The maximum can have dropped below what was spent, when a Vermillion mutagen wore off
  const spent = Math.min(used, max);
  if ( !(spent > 0) ) return;
  await maledict.update({ "system.uses.spent": spent - 1 });
  await sayLine(actor, "Sanguine Mastery", `${escape(actor.name)}'s critical hit gives back a use of Blood Maledict.`);
});

