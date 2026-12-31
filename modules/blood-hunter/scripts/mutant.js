/**
 * Order of the Mutant: concocting, drinking and flushing mutagens.
 */
import {
  MODULE_ID, afterUse, asPlayerOf, attackWith, autoUse, beforeUse, belowHalf, bhFlag, bhLevel, choose, confirm, deleteEffects, escape,
  feature, guarded, hasFeature, heal, isBH, note, ownActivity, ownEffects, pickMany, remote, report, sayLine, tokensOf, useActivity
} from "./core.js";
import { applyEffect, onTurnStart } from "./effects.js";

const CRAFT = "mu-mutagencraft";
const OPEN = "";

const formulas = actor => actor.items.filter(i => i.system.identifier?.startsWith("mutagen-"))
  .sort((a, b) => a.name.localeCompare(b.name));
const slugOf = item => item.system.identifier.slice("mutagen-".length);
const mutagenItem = (actor, slug) => feature(actor, `mutagen-${slug}`);
const plainName = (actor, slug) => mutagenItem(actor, slug)?.name ?? slug;
const nameFor = (actor, slug) => escape(plainName(actor, slug));
const optionFor = (actor, slug) => ({ value: slug, label: plainName(actor, slug), img: mutagenItem(actor, slug)?.img });
const active = actor => ownEffects(actor, "mutagen-boon");

/** Mutagens not drunk yet: what was concocted, with "" for vials left to decide later. */
function vials(actor) {
  const left = feature(actor, CRAFT)?.system.uses?.value ?? 0;
  const named = (bhFlag(actor, "vials") ?? []).filter(slug => mutagenItem(actor, slug)).slice(0, left);
  return [...named, ...Array(Math.max(0, left - named.length)).fill(OPEN)];
}

/* -------------------------------------------- */
/*  Concocting                                  */
/* -------------------------------------------- */

async function concoct(actor) {
  const known = formulas(actor);
  const now = vials(actor);
  if ( !known.length ) return ui.notifications.warn("You don't know any mutagen formulas yet.");
  if ( !now.length ) return ui.notifications.warn("You have used all your mutagens. You concoct more when you finish a short or long rest.");
  const options = [{ value: OPEN, label: "Decide when I drink it" }, ...known.map(i => ({ value: slugOf(i), label: i.name }))];
  const picked = await pickMany("Concoct Mutagens", "<p>Which mutagens do you concoct?</p>", now.map((slug, i) => ({
    name: `vial${i}`, label: now.length > 1 ? `Mutagen ${i + 1}` : "Mutagen", options, value: slug
  })), { ok: "Concoct" });
  if ( !picked ) return;
  const chosen = now.map((slug, i) => picked[`vial${i}`]).filter(Boolean);
  await actor.setFlag(MODULE_ID, "vials", chosen);
  if ( chosen.length ) await sayLine(actor, "Mutagencraft", `${escape(actor.name)} concocts ${chosen.map(s => nameFor(actor, s)).join(", ")}.`);
}

remote("concoct", actorUuid => concoct(fromUuidSync(actorUuid)));

Hooks.on("dnd5e.restCompleted", guarded("Concocting after a rest", async actor => {
  if ( !isBH(actor) || !actor.isOwner || !hasFeature(actor, CRAFT) ) return;
  if ( bhFlag(actor, "vials") ) await actor.unsetFlag(MODULE_ID, "vials");
  if ( formulas(actor).length ) await asPlayerOf(actor, "concoct", actor.uuid);
}));

/* -------------------------------------------- */
/*  Drinking                                    */
/* -------------------------------------------- */

beforeUse(async (activity, { config }) => {
  const actor = activity.actor;
  if ( !isBH(actor) || !activity.item.system.identifier?.startsWith("mutagen-") || (activity.name !== "Consume") || autoUse(config)?.free ) return;
  const slug = slugOf(activity.item);
  const left = vials(actor);
  if ( !left.length ) {
    ui.notifications.warn("You have no mutagens left. You concoct more when you finish a short or long rest.");
    return false;
  }
  if ( active(actor).some(e => bhFlag(e, "mutagen") === slug) ) {
    ui.notifications.warn(`${activity.item.name} is already affecting you.`);
    return false;
  }
  if ( !left.includes(slug) && !left.includes(OPEN) ) {
    return confirm("Mutagencraft", `<p>You concocted ${left.map(s => nameFor(actor, s)).join(" and ")}, not ${escape(activity.item.name)}.
      Drink ${escape(activity.item.name)} anyway? It replaces ${nameFor(actor, left[0])}.</p>`, { yes: "Drink it", no: "Cancel" });
  }
});

async function takeEffect(actor, slug) {
  const item = mutagenItem(actor, slug);
  for ( const key of ["mutagen-boon", "mutagen-side"] ) {
    const effect = item.effects.find(e => bhFlag(e, "key") === key);
    if ( !effect ) continue;
    const changes = Object.entries(bhFlag(effect, "scaling") ?? {})
      .filter(([level]) => bhLevel(actor) >= Number(level)).flatMap(([, extra]) => extra);
    // Several mutagens can be active at once
    await applyEffect(actor, item, key, actor, { changes, flags: { stack: true } });
  }
}

const endMutagen = (actor, slug) => deleteEffects(actor.effects.filter(e => bhFlag(e, "mutagen") === slug));

afterUse(async workflow => {
  const { actor, activity } = workflow;
  if ( !isBH(actor) || !activity?.item?.system.identifier?.startsWith("mutagen-") || (activity.name !== "Consume") ) return;
  const slug = slugOf(activity.item);
  const left = vials(actor);
  left.splice(Math.max(0, left.includes(slug) ? left.indexOf(slug) : left.indexOf(OPEN)), 1);
  const craft = feature(actor, CRAFT);
  if ( craft ) await craft.update({ "system.uses.spent": (craft.system.uses.spent ?? 0) + 1 });
  await actor.setFlag(MODULE_ID, "vials", left.filter(Boolean));
  await takeEffect(actor, slug);
});

/** Drink a Mutagen: pick from what is left. */
async function drink(actor) {
  const left = vials(actor);
  if ( !left.length ) return ui.notifications.warn("You have no mutagens left. You concoct more when you finish a short or long rest.");
  const slugs = left.includes(OPEN) ? formulas(actor).map(slugOf) : [...new Set(left)];
  const options = slugs.filter(s => !active(actor).some(e => bhFlag(e, "mutagen") === s))
    .map(s => ({ ...optionFor(actor, s), hint: left.includes(s) ? "concocted" : "" }));
  if ( !options.length ) return ui.notifications.warn("Every mutagen you have is already affecting you.");
  const slug = await choose("Drink a Mutagen", "<p>Which mutagen do you drink?</p>", options, { always: true });
  if ( slug ) await useActivity(ownActivity(mutagenItem(actor, slug), "Consume"), { auto: {} });
}

// Consuming the mutagen is the bonus action, so this only asks which one and nothing is spent on it
beforeUse(async activity => {
  const { actor } = activity;
  if ( !isBH(actor) || (activity.item.system.identifier !== CRAFT) || (activity.name !== "Drink a Mutagen") ) return;
  drink(actor).catch(err => report("Drinking a mutagen failed", err));
  return false;
});

afterUse(async ({ actor, activity }) => {
  if ( !isBH(actor) || (activity?.item?.system.identifier !== CRAFT) ) return;
  if ( activity.name === "Concoct Mutagens" ) await concoct(actor);
  else if ( activity.name === "Flush Mutagens" ) {
    const names = active(actor).map(e => nameFor(actor, bhFlag(e, "mutagen")));
    await deleteEffects(actor.effects.filter(e => bhFlag(e, "mutagen")));
    await sayLine(actor, "Mutagencraft", names.length ? `${escape(actor.name)} flushes ${names.join(", ")}.` : "There was nothing to flush.");
  }
});

/* -------------------------------------------- */
/*  Single mutagens                             */
/* -------------------------------------------- */

afterUse(async ({ actor, activity }) => {
  if ( !isBH(actor) ) return;
  if ( activity?.name === "Cruelty Attack" ) {
    // Not awaited: the attack has a card of its own
    attackWith(actor, "Cruelty Attack");
  }
  else if ( activity?.name === "In or Out of Sunlight" ) {
    const side = actor.effects.find(e => (bhFlag(e, "key") === "mutagen-side") && (bhFlag(e, "mutagen") === "nighteye"));
    if ( !side ) return ui.notifications.warn("Nighteye isn't affecting you.");
    await side.update({ disabled: !side.disabled });
    await sayLine(actor, "Nighteye", side.disabled ? "Out of direct sunlight, no penalty."
      : "In direct sunlight: disadvantage on attack rolls and on sight-based Perception checks.");
  }
});

beforeUse(async activity => {
  if ( (activity.name !== "Cruelty Attack") || !isBH(activity.actor) || bhFlag(activity.actor, "mutagenCruelty") ) return;
  ui.notifications.warn("Drink the Cruelty mutagen first.");
  return false;
});

const isNighteye = effect => (bhFlag(effect, "mutagen") === "nighteye") && (bhFlag(effect, "key") === "mutagen-boon");

/** Darkvision from Nighteye reaches the token's sight, and goes back to what it was afterwards. */
async function syncSight(token) {
  if ( !token.isOwner ) return;
  const before = token.getFlag(MODULE_ID, "sightBefore");
  if ( !active(token.actor).some(isNighteye) ) {
    if ( before ) await token.update({
      "sight.range": before.range, "sight.visionMode": before.visionMode, [`flags.${MODULE_ID}.-=sightBefore`]: null
    });
    return;
  }
  const reach = token.actor.system.attributes.senses?.darkvision ?? 60;
  const { enabled, range, visionMode } = token.sight;
  if ( before || !enabled || (range >= reach) ) return;
  await token.update({ "sight.range": reach, "sight.visionMode": "darkvision", [`flags.${MODULE_ID}.sightBefore`]: { range, visionMode } });
}

for ( const hook of ["createActiveEffect", "deleteActiveEffect"] ) {
  Hooks.on(hook, guarded("Nighteye", async (effect, options, userId) => {
    if ( (userId !== game.user.id) || !(effect.parent instanceof Actor) || !isNighteye(effect) ) return;
    for ( const token of tokensOf(effect.parent) ) await syncSight(token);
  }));
}
Hooks.on("createToken", guarded("Nighteye", async token => {
  if ( game.user.isActiveGM && isBH(token.actor) ) await syncSight(token);
}));

onTurnStart(async actor => {
  if ( !isBH(actor) || !bhFlag(actor, "mutagenReconstruction") ) return;
  if ( belowHalf(actor) ) await heal(actor, actor.system.attributes.prof ?? 2, "Reconstruction");
});

/* -------------------------------------------- */
/*  Strange Metabolism (7)                      */
/* -------------------------------------------- */

beforeUse(async (activity, { workflow }) => {
  const actor = activity.actor;
  if ( !isBH(actor) || (activity.item.system.identifier !== "mu-strange-metabolism") ) return;
  const sides = ownEffects(actor, "mutagen-side");
  if ( !sides.length ) {
    ui.notifications.warn("No mutagen is giving you a side effect right now.");
    return false;
  }
  const id = await choose("Strange Metabolism", "<p>Which side effect do you ignore for a minute?</p>", sides.map(e => ({
    value: e.id, label: e.name.replace(": Side Effect", ""), hint: e.description.replace(/<[^>]*>/g, ""), img: e.img
  })));
  if ( !id ) return false;
  note(workflow, { side: id });
});

afterUse(async workflow => {
  const { actor, activity } = workflow;
  if ( !isBH(actor) || (activity?.item?.system.identifier !== "mu-strange-metabolism") ) return;
  const side = actor.effects.get(autoUse(workflow)?.side);
  if ( !side ) return;
  await side.update({ disabled: true });
  await applyEffect(actor, feature(actor, "mu-strange-metabolism"), "metabolism", actor, {
    name: `Strange Metabolism (${side.name.replace(": Side Effect", "")})`, flags: { suspends: side.id }
  });
});

Hooks.on("deleteActiveEffect", guarded("Strange Metabolism ending", async (effect, options, userId) => {
  if ( (userId !== game.user.id) || !(effect.parent instanceof Actor) ) return;
  // The mutagen itself has ended, so there is nothing left to ignore
  if ( bhFlag(effect, "key") === "mutagen-side" ) {
    return deleteEffects(ownEffects(effect.parent, "metabolism").filter(e => bhFlag(e, "suspends") === effect.id));
  }
  if ( bhFlag(effect, "key") !== "metabolism" ) return;
  const side = effect.parent?.effects?.get(bhFlag(effect, "suspends"));
  if ( !side?.disabled ) return;
  await side.update({ disabled: false });
  await sayLine(effect.parent, "Strange Metabolism", `The side effect of ${escape(side.name.replace(": Side Effect", ""))} is back.`);
}));

/* -------------------------------------------- */
/*  Exalted Mutation (18)                       */
/* -------------------------------------------- */

beforeUse(async (activity, { workflow }) => {
  const actor = activity.actor;
  if ( !isBH(actor) || (activity.item.system.identifier !== "mu-exalted-mutation") ) return;
  const now = active(actor).map(e => bhFlag(e, "mutagen"));
  if ( !now.length ) {
    ui.notifications.warn("No mutagen is affecting you right now.");
    return false;
  }
  const others = formulas(actor).map(slugOf).filter(s => !now.includes(s));
  const picked = await pickMany("Exalted Mutation", "<p>Swap one mutagen for another.</p>", [
    { name: "end", label: "End", options: now.map(s => optionFor(actor, s)) },
    { name: "start", label: "Start", options: others.map(s => optionFor(actor, s)) }
  ], { ok: "Swap" });
  if ( !picked?.end || !picked.start ) return false;
  note(workflow, { swap: picked });
});

afterUse(async workflow => {
  const { actor, activity } = workflow;
  const swap = autoUse(workflow)?.swap;
  if ( !swap || !isBH(actor) || (activity?.item?.system.identifier !== "mu-exalted-mutation") ) return;
  await endMutagen(actor, swap.end);
  await takeEffect(actor, swap.start);
  await sayLine(actor, "Exalted Mutation", `${nameFor(actor, swap.end)} gives way to ${nameFor(actor, swap.start)}.`);
});
