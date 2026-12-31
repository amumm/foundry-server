/**
 * Crimson rites: putting one on a weapon, ending it, the Rite of the Dawn's light and Rite Revival.
 */
import {
  MODULE_ID, afterUse, beforeUse, bhFlag, choose, createEffects, deleteEffects, escape, guarded, hasActiveRite,
  hasFeature, isBH, lastingUuid, note, ownEffects, report, riteOn, riteWeapons, sayLine, tokensOf, useActivity
} from "./core.js";
import { isHybrid } from "./data.js";
import { endAtRest } from "./effects.js";

const isRite = item => item?.system?.identifier?.startsWith("rite-");
const PREDATORY = "ly-predatory-strikes";

/** Weapons in hand. A lycan's unarmed strikes also count, as one weapon, while in hybrid form. */
function weaponsInHand(actor) {
  return actor.items.filter(i => {
    if ( i.type !== "weapon" ) return false;
    if ( i.system.identifier === PREDATORY ) return isHybrid(actor);
    return i.system.equipped && (i.system.type?.value !== "natural");
  });
}

/* -------------------------------------------- */
/*  Activating                                  */
/* -------------------------------------------- */

const startOf = rite => rite.system.activities?.getByType("enchant")[0];

// From the Crimson Rite feature itself: ask which rite, then use that one
beforeUse(async activity => {
  const actor = activity.actor;
  if ( !isBH(actor) || (activity.item.system.identifier !== "crimson-rite") || (activity.name !== "Activate a Rite") ) return;
  const rites = actor.items.filter(i => isRite(i) && startOf(i));
  if ( !rites.length ) {
    ui.notifications.warn(`${actor.name} doesn't know any crimson rites. They are chosen when you gain Crimson Rite at 2nd level.`);
    return false;
  }
  const id = await choose("Crimson Rite", "<p>Which rite do you activate?</p>", rites.map(r => ({ value: r.id, label: r.name, img: r.img })));
  if ( id ) useActivity(startOf(actor.items.get(id))).catch(err => report("Activating a rite failed", err));
  return false;
});

beforeUse(async (activity, { workflow }) => {
  const actor = activity.actor;
  if ( !isBH(actor) || !isRite(activity.item) || (activity.type !== "enchant") ) return;
  const weapons = weaponsInHand(actor);
  if ( !weapons.length ) {
    ui.notifications.warn(hasFeature(actor, "ly-hybrid-transformation")
      ? "Equip a weapon first, or transform to put the rite on your Predatory Strikes."
      : "Equip a weapon first. A rite goes on a weapon you are holding.");
    return false;
  }
  const slug = activity.item.system.identifier.slice("rite-".length);
  const id = await choose(activity.item.name, "<p>Which weapon gets the rite?</p>", weapons.map(w => ({
    value: w.id, label: w._source.name, img: w.img, hint: riteOn(w) ? `replaces ${riteOn(w).name.replace(" (Enchantment)", "")}` : ""
  })));
  if ( !id ) return false;
  const weapon = actor.items.get(id);
  if ( bhFlag(riteOn(weapon), "rite") === slug ) {
    ui.notifications.info(`${weapon.name} already has this rite.`);
    return false;
  }
  note(workflow, { weapon: id });
});

afterUse(async workflow => {
  const id = workflow.workflowOptions?.bloodHunter?.weapon;
  const weapon = id ? workflow.actor?.items.get(id) : null;
  if ( !weapon || !isRite(workflow.item) ) return;
  const activity = workflow.actor.items.get(workflow.item.id)?.system.activities.get(workflow.activity.id);
  const profile = activity?.effects[0]?._id;
  // Foundry forgets an effect on a weapon that an unlinked token still shares with its actor, so give the token its own copy
  if ( workflow.actor.isToken ) await weapon.setFlag(MODULE_ID, "ownCopy", true);
  if ( !profile ) return;
  // Before the new one, or the chat card names the weapon with both
  await clearRites(workflow.actor, [weapon]);
  await activity.applyEnchantment(profile, weapon, { chatMessage: workflow.chatCard, strict: false });
});

/** A weapon holds one rite at a time. */
Hooks.on("createActiveEffect", guarded("Starting a rite", async (effect, options, userId) => {
  const weapon = effect.parent;
  if ( (userId !== game.user.id) || !bhFlag(effect, "rite") || !(weapon instanceof Item) ) return;
  const others = weapon.effects.filter(e => (e.id !== effect.id) && bhFlag(e, "rite"));
  if ( others.length ) await weapon.deleteEmbeddedDocuments("ActiveEffect", others.map(e => e.id));
  if ( (bhFlag(effect, "rite") === "dawn") && weapon.actor ) await startDawn(weapon.actor, effect);
}));

Hooks.on("deleteActiveEffect", guarded("Ending a rite", async (effect, options, userId) => {
  if ( (userId === game.user.id) && (bhFlag(effect, "rite") === "dawn") ) await endDawn(effect.parent?.actor);
}));

// Sold, given away, dropped or broken
Hooks.on("deleteItem", guarded("Losing a rite weapon", async (item, options, userId) => {
  if ( (userId === game.user.id) && item.effects.some(e => bhFlag(e, "rite") === "dawn") ) await endDawn(item.actor);
}));

/** Nobody else gets the benefit of a rite, so it doesn't travel with a weapon that changes hands. */
Hooks.on("preCreateItem", item => {
  const effects = item._source.effects ?? [];
  if ( effects.some(e => bhFlag(e, "rite") && (e.type === "enchantment")) && (item.type === "weapon") ) {
    item.updateSource({ effects: effects.filter(e => !bhFlag(e, "rite")) }, { recursive: false });
  }
});

/* -------------------------------------------- */
/*  Ending                                      */
/* -------------------------------------------- */

const ritesOn = weapon => weapon.effects.filter(e => bhFlag(e, "rite"));

export async function clearRites(actor, weapons = actor.items.filter(i => i.type === "weapon")) {
  for ( const weapon of weapons ) {
    const rites = ritesOn(weapon);
    if ( rites.length ) await weapon.deleteEmbeddedDocuments("ActiveEffect", rites.map(e => e.id));
  }
}

afterUse(async ({ actor, activity }) => {
  if ( !isBH(actor) || (activity?.item?.system.identifier !== "crimson-rite") ) return;
  const weapons = riteWeapons(actor);
  if ( !weapons.length ) return ui.notifications.info(`${actor.name} has no active crimson rites.`);
  const choice = weapons.length === 1 ? weapons[0].id : await choose("End a Rite", "<p>Which rite ends?</p>", [
    ...weapons.map(w => ({ value: w.id, label: w.name, img: w.img })), { value: "all", label: "All of them" }
  ]);
  if ( !choice ) return;
  const ended = choice === "all" ? weapons : [actor.items.get(choice)];
  const names = ended.map(w => escape(w.name)).join(", ");
  await clearRites(actor, ended);
  await sayLine(actor, "Crimson Rite", `The rite ends on ${names}.`);
});

Hooks.on("dnd5e.restCompleted", guarded("Ending rites on a rest", async (actor, result) => {
  if ( !isBH(actor) || !actor.isOwner ) return;
  await clearRites(actor);
  await endDawn(actor);
  await endAtRest(actor, result);
}));

/* -------------------------------------------- */
/*  Rite of the Dawn                            */
/* -------------------------------------------- */

const LIGHT_KEY = "lightBeforeDawn";
const isDawnLit = actor => ownEffects(actor, "dawn").length > 0;

const isBurning = (actor, uuid) => actor.items.some(i => i.effects.some(e => e.uuid === uuid));

async function lightToken(token) {
  if ( !token?.isOwner || token.getFlag(MODULE_ID, LIGHT_KEY) ) return;
  const now = foundry.utils.deepClone(token._source.light);
  if ( now.bright >= 20 ) return;
  await token.update({
    light: { ...now, bright: 20, dim: Math.max(20, now.dim), color: now.color ?? "#ffe8a3", alpha: 0.3 },
    [`flags.${MODULE_ID}.${LIGHT_KEY}`]: now
  });
}

async function startDawn(actor, rite) {
  await createEffects(actor, [{
    name: "Rite of the Dawn",
    img: rite.img,
    origin: rite.uuid,
    description: "Resistance to necrotic damage, and the weapon sheds bright light for 20 feet.",
    changes: [{ key: "system.traits.dr.value", mode: CONST.ACTIVE_EFFECT_MODES.ADD, value: "necrotic" }],
    flags: { [MODULE_ID]: { key: "dawn", source: lastingUuid(actor), rite: rite.uuid } }
  }]);
  for ( const token of tokensOf(actor) ) await lightToken(token);
}

async function darkenToken(token) {
  const before = token.getFlag(MODULE_ID, LIGHT_KEY);
  if ( before && token.isOwner ) await token.update({ light: before, [`flags.${MODULE_ID}.-=${LIGHT_KEY}`]: null });
}

/** End what the Rite of the Dawn gives once the rite itself is gone, whether it was ended or left with its weapon. */
async function endDawn(actor) {
  if ( !actor ) return;
  await deleteEffects(actor.effects.filter(e => (bhFlag(e, "key") === "dawn") && !isBurning(actor, bhFlag(e, "rite"))));
  if ( isDawnLit(actor) ) return;
  for ( const token of tokensOf(actor) ) await darkenToken(token);
}

// A token placed while the rite is already burning, or copied from one that was lit
Hooks.on("createToken", guarded("Lighting a token", async token => {
  if ( !game.user.isActiveGM || !isBH(token.actor) ) return;
  if ( isDawnLit(token.actor) ) await lightToken(token);
  else await darkenToken(token);
}));

/* -------------------------------------------- */
/*  Rite Revival (Ghostslayer 18)               */
/* -------------------------------------------- */

/**
 * Massive damage kills outright: what is left after reaching 0 is at least the hit point maximum. Midi-QOL passes the damage
 * options on to the update that follows and the system doesn't, so the actor is remembered as well.
 */
const killed = new WeakSet();
Hooks.on("dnd5e.preApplyDamage", (actor, amount, updates, options) => {
  const hp = actor.system.attributes?.hp;
  killed.delete(actor);
  if ( !hp || ((amount - (hp.temp ?? 0) - hp.value) < hp.effectiveMax) ) return;
  options.bloodHunterKilled = true;
  killed.add(actor);
  setTimeout(() => killed.delete(actor), 1000);
});

Hooks.on("preUpdateActor", (actor, changes, options) => {
  const hp = foundry.utils.getProperty(changes, "system.attributes.hp.value");
  if ( (hp === undefined) || (hp > 0) || options.bloodHunterKilled || killed.has(actor) || !(actor.system.attributes?.hp?.value > 0) ) return;
  if ( !hasFeature(actor, "gs-rite-revival") || !hasActiveRite(actor) ) return;
  foundry.utils.setProperty(changes, "system.attributes.hp.value", 1);
  options.bloodHunterRiteRevival = true;
});

Hooks.on("updateActor", guarded("Rite Revival", async (actor, changes, options, userId) => {
  if ( (userId !== game.user.id) || !options.bloodHunterRiteRevival ) return;
  await clearRites(actor);
  await sayLine(actor, "Rite Revival", `${escape(actor.name)}'s crimson rites end and they drop to 1 hit point instead of 0.`);
}));
