/**
 * Brand of Castigation and what each order adds to it, plus Hardened Soul.
 */
import {
  BH_CLASS, MODES, MODULE_ID, afterUse, aim, asGM, asPlayerOf, ask, autoUse, beforeUse, bhFlag, checksSaves, confirm, cureEffects,
  damageRolled, dealDamage, dealtFor, deleteEffects, distanceBetween, escape, feature, guarded, hasFeature, hemocraft, isBH, lacksGM,
  midiConfig, named, nameOf, ownActivity, ownEffects, pickTarget, remote, report, riteOn, sayLine, sceneTokens, sees, struck, tokenFor, useActivity
} from "./core.js";
import { isHybrid } from "./data.js";
import { applyEffect, hasEffect, hunterOf } from "./effects.js";
import { avoids, failedOn, onCardSave, onHandSave } from "./saves.js";

const BRAND = "brand-of-castigation";
const RETALIATION = "Brand of Castigation";

const isBranded = (actor, hunter) => ownEffects(actor, "branded", hunter).length > 0;

/* -------------------------------------------- */
/*  Applying and dismissing                     */
/* -------------------------------------------- */

/** Every brand a blood hunter has out, in any scene. */
function brandsOf(hunter) {
  const actors = new Set(game.actors);
  for ( const scene of game.scenes ) {
    for ( const token of scene.tokens ) if ( !token.actorLink && token.actor ) actors.add(token.actor);
  }
  return [...actors].flatMap(actor => ownEffects(actor, "branded", hunter));
}

remote("clearBrands", async hunterUuid => {
  const brands = brandsOf(fromUuidSync(hunterUuid));
  await deleteEffects(brands);
  return brands.length;
});

/** Brand a creature. A blood hunter has one brand at a time. */
export async function applyBrand(hunter, token) {
  const item = feature(hunter, BRAND);
  if ( !item || !token?.actor ) return;
  await asGM("clearBrands", hunter.uuid);
  const changes = [];
  let note = "";
  if ( hasFeature(hunter, "brand-of-tethering") ) note += "<p>It can't take the Dash action, and teleporting or leaving the plane triggers the Tether.</p>";
  if ( hasFeature(hunter, "gs-brand-of-sundering") ) note += "<p>If it is incorporeal, it can't move through creatures or objects.</p>";
  if ( hasFeature(hunter, "mu-brand-axiom") ) {
    changes.push(["system.traits.ci.value", MODES.ADD, "invisible"]);
    note += "<p>It can't be invisible, disguised by illusions or in another form.</p>";
  }
  const base = item.effects.find(e => bhFlag(e, "key") === "branded")?.description ?? "";
  // Before the brand makes it immune to being invisible, or DAE takes that condition away at the same time
  const illusions = hasFeature(hunter, "mu-brand-axiom") ? token.actor.effects.filter(isIllusion) : [];
  await cureEffects(illusions);
  await applyEffect(hunter, item, "branded", token.actor, { changes, description: base + note });
  await sayLine(hunter, RETALIATION, `${escape(nameOf(token))} is branded.`);
  if ( illusions.length ) await sayLine(hunter, "Brand of Axiom", `${escape(nameOf(token))} loses ${named(illusions).join(", ")}.`);
  if ( hasFeature(hunter, "mu-brand-axiom") && isTransformed(token.actor) ) await forceTrueForm(hunter, token);
}

/** Direction from one token to another, as a compass word. */
function direction(from, to) {
  const angle = Math.atan2(to.center.y - from.center.y, to.center.x - from.center.x) * (180 / Math.PI);
  const words = ["east", "south-east", "south", "south-west", "west", "north-west", "north", "north-east"];
  return words[Math.round(((angle + 360) % 360) / 45) % 8];
}

// Used from the sheet: settle who gets the brand before the use is spent
beforeUse(async (activity, { token, config }) => {
  const hunter = activity.actor;
  if ( !isBH(hunter) || (activity.item.system.identifier !== BRAND) || (activity.name !== "Brand") || autoUse(config) ) return;
  const target = await pickTarget(token ?? tokenFor(hunter), config, {
    title: RETALIATION, question: "Which creature did you damage with a rite weapon?"
  });
  if ( !target || lacksGM([target]) ) return false;
  aim(config, [target]);
});

afterUse(async workflow => {
  const { activity, actor: hunter } = workflow;
  if ( !isBH(hunter) || (activity?.item?.system.identifier !== BRAND) ) return;
  if ( activity.name === "Brand" ) {
    const [target] = workflow.targets ?? [];
    if ( target ) await applyBrand(hunter, target);
  }
  else if ( activity.name === "Dismiss Brand" ) {
    const count = await asGM("clearBrands", hunter.uuid);
    await sayLine(hunter, RETALIATION, count ? "the brand fades." : "there is no brand to dismiss.");
  }
  else if ( activity.name === "Sense Brand" ) {
    const mine = tokenFor(hunter);
    const branded = sceneTokens().find(t => isBranded(t.actor, hunter));
    await sayLine(hunter, RETALIATION, branded && mine
      ? `the brand on ${escape(nameOf(branded))} lies to the ${direction(mine, branded)}.`
      : "your brand is on nobody in this scene.", { whisper: [game.user.id, ...game.users.filter(u => u.isGM).map(u => u.id)] });
  }
});

/** Fights in which a blood hunter doesn't want to be asked again, by actor. */
const quiet = new Map();

/** The question each blood hunter has open, by actor. It resolves to the creature it was about. */
const asking = new Map();

/** After damaging a creature with a rite weapon, offer to brand it. Attacks in quick succession are asked about in turn. */
afterUse(async workflow => {
  const hunter = workflow.actor;
  if ( !isBH(hunter) || !workflow.activity?.attack || !riteOn(workflow.item) || !feature(hunter, BRAND) ) return;
  const hurt = hurtBy(workflow);
  const { uuid } = hunter;
  const question = (asking.get(uuid) ?? Promise.resolve(null)).then(answered => offerBrand(hunter, hurt, answered)).catch(err => {
    report("Could not offer the brand", err);
    return null;
  });
  asking.set(uuid, question);
  await question;
  if ( asking.get(uuid) === question ) asking.delete(uuid);
}, { last: true });

/** Resolves to the creature the player has now answered about. */
async function offerBrand(hunter, hurt, answered) {
  const item = feature(hunter, BRAND);
  if ( !(item?.system.uses?.value > 0) ) return null;
  const target = hurt.find(t => (t.actor?.system.attributes?.hp?.value > 0) && !isBranded(t.actor, hunter));
  const fight = game.combat?.started ? game.combat.id : null;
  if ( !target || (target === answered) || (fight && (quiet.get(hunter.uuid) === fight)) ) return answered;
  if ( !game.users.activeGM && !target.actor.isOwner ) return answered;
  const answer = await ask({
    title: RETALIATION,
    content: `<p>Brand <strong>${escape(nameOf(target))}</strong>? You can do this once between rests, and it replaces any brand
      you already have out.</p>`,
    timeout: 60,
    buttons: [
      { action: "yes", label: "Brand it" }, { action: "no", label: "Not now" },
      ...(fight ? [{ action: "quiet", label: "Not this fight" }] : [])
    ]
  });
  if ( answer === "quiet" ) quiet.set(hunter.uuid, fight);
  else if ( answer === "yes" ) await useActivity(ownActivity(item, "Brand"), { targets: [target] });
  return target;
}

/* -------------------------------------------- */
/*  Retaliation                                 */
/* -------------------------------------------- */

/** Tokens that took damage from a workflow. Relies on the dice alone when Midi-QOL didn't work out the damage. */
export function hurtBy(workflow) {
  if ( workflow.damageList?.length ) {
    // Damage that was rolled after a miss is listed as well
    const landed = d => d.wasHit || (midiConfig().autoCheckHit === "none");
    return workflow.damageList.filter(d => landed(d) && ((d.hpDamage > 0) || (d.tempDamage > 0)))
      .map(d => fromUuidSync(d.targetUuid ?? d.tokenUuid ?? "")?.object).filter(t => t?.actor);
  }
  if ( !damageRolled(workflow) ) return [];
  if ( workflow.damageRolls?.every(r => r.options?.type in CONFIG.DND5E.healingTypes) ) return [];
  const hit = workflow.activity?.attack ? struck(workflow) : [...(workflow.targets ?? [])].filter(t => !avoids(workflow, t));
  return hit.filter(t => t.actor);
}

/**
 * Damage by a branded creature that a save avoids, while the saves are rolled by hand: who did it, by message id, or null once the
 * brand has answered it.
 */
const undecided = new Map();

afterUse(async workflow => {
  const { actor: attacker, activity } = workflow;
  // A brand answers what a creature does, not another brand, or two blood hunters who branded each other would never stop
  if ( !ownEffects(attacker, "branded").length || (dealtFor(workflow) === RETALIATION) ) return;
  const attackerToken = tokenFor(attacker) ?? workflow.token;
  if ( !attackerToken ) return;
  if ( !checksSaves() && workflow.hasSave && !activity.attack && (activity.damage?.onSave === "none") ) {
    const { chatCard: card } = workflow;
    if ( !damageRolled(workflow) || !card || undecided.has(card.id) ) return;
    // Some may have saved before the damage was rolled
    const answered = await retaliate(attackerToken, failedOn(card));
    undecided.set(card.id, answered ? null : attackerToken);
  }
  else await retaliate(attackerToken, hurtBy(workflow));
});

onCardSave(async ({ card, token, saved }) => {
  const attacker = undecided.get(card.id);
  if ( saved || !attacker ) return;
  // Once for the whole spell, even if several creatures fail at the same time
  undecided.set(card.id, null);
  if ( !(await retaliate(attacker, [token])) ) undecided.set(card.id, attacker);
});

/** The brands on a creature answer the damage it did, if that was to their blood hunter or somebody near them. Resolves to whether any did. */
async function retaliate(attackerToken, hurt) {
  let answered = false;
  if ( !hurt.length ) return answered;
  for ( const brand of ownEffects(attackerToken.actor, "branded") ) {
    const hunter = hunterOf(brand);
    const hunterToken = tokenFor(hunter);
    if ( !hunterToken ) continue;
    const near = t => (t !== attackerToken) && (distanceBetween(t, hunterToken) <= 5) && sees(hunterToken, t);
    if ( !hurt.some(t => (t === hunterToken) || (t.actor === hunter) || near(t)) ) continue;
    const mult = Number(hunter.system.scale?.[BH_CLASS]?.["brand-mult"]?.value ?? 1) || 1;
    answered = true;
    await dealDamage(hunter, attackerToken, Math.max(1, hemocraft(hunter).mod) * mult, "psychic", RETALIATION);
  }
  return answered;
}

/* -------------------------------------------- */
/*  Brand of Tethering (13)                     */
/* -------------------------------------------- */

const LEAVES = new RegExp(["teleport", "misty step", "dimension door", "thunder step", "far step", "fey step", "plane shift",
  "etherealness", "blink", "tree stride", "word of recall", "arcane gate", "transport via plants", "shadow step", "scatter",
  "astral projection", "\\bgate\\b", "ethereal"].join("|"), "i");

/** Whether using this looks like it moves the user somewhere without crossing the space between. */
function leaves(activity) {
  const { item } = activity;
  const text = (item.system.description?.value ?? "").replace(/<[^>]*>/g, " ");
  return LEAVES.test(`${item.name} ${activity.name}`) || /\byou (?:can )?(?:magically )?teleport|teleports? (?:up to|to an unoccupied)/i.test(text);
}

beforeUse(async activity => {
  const actor = activity.actor;
  const hunters = ownEffects(actor, "branded").map(hunterOf).filter(h => hasFeature(h, "brand-of-tethering"));
  // A feature that casts a spell comes by here twice: for itself, then for the spell. The spell is the one that counts.
  if ( !hunters.length || (activity.type === "cast") || !leaves(activity) ) return;
  const token = tokenFor(actor);
  if ( !token ) return;
  for ( const hunter of hunters ) {
    const answer = await confirm("Brand of Tethering", `<p>${escape(actor.name)} is branded by ${escape(hunter.name)}. Is it about to
      teleport or leave this plane with ${escape(activity.item.name)}? If so, the Tether deals 4d6 psychic damage and a failed Wisdom save
      stops it.</p>`, { yes: "Yes, roll the Tether", no: "No" });
    if ( !answer ) continue;
    const failed = await asPlayerOf(hunter, "tether", hunter.uuid, token.document.uuid);
    if ( failed ) await staysPut(hunter, token);
  }
});

/** Roll the Tether for its blood hunter. Resolves to whether the creature failed its save. */
remote("tether", async (hunterUuid, tokenUuid) => {
  const activity = ownActivity(feature(fromUuidSync(hunterUuid), "brand-of-tethering"), "Tether");
  const token = fromUuidSync(tokenUuid)?.object;
  if ( !activity || !token ) return false;
  const workflow = await useActivity(activity, { targets: [token] });
  return !!workflow && checksSaves() && [...(workflow.failedSaves ?? [])].some(t => t.document.uuid === tokenUuid);
});

const staysPut = (hunter, token) => sayLine(hunter, "Brand of Tethering",
  `${escape(nameOf(token))} fails to get away and stays where it is.`);

/* -------------------------------------------- */
/*  Brand of Axiom (Mutant 11)                  */
/* -------------------------------------------- */

// By the names of the 2014 and 2024 effects. An illusion that torments the creature, such as Phantasmal Force, isn't one it benefits from.
const ILLUSIONS = /(?<!see )invisib|disguise|(?<!seeing )illusion|seeming|changed appearance|mirror image|^duplicate [a-c]$|^masked$|\bblur(red)?\b/i;
const isIllusion = effect => effect.statuses.has("invisible") || ILLUSIONS.test(effect.name);
const isTransformed = actor => !!actor.isPolymorphed || !!actor.getFlag("dnd5e", "isPolymorphed");

async function forceTrueForm(hunter, token) {
  const item = feature(hunter, "mu-brand-axiom");
  const workflow = await useActivity(ownActivity(item, "Force True Form"), { targets: [token] });
  if ( workflow && checksSaves() && workflow.failedSaves?.has(token) ) await revert(hunter, item, token);
}

async function revert(hunter, item, token) {
  if ( !hasEffect(token.actor, "axiom-stunned", hunter) ) await applyEffect(hunter, item, "axiom-stunned", token.actor);
  if ( isTransformed(token.actor) ) await asGM("revertForm", token.document.uuid);
  else await sayLine(hunter, "Brand of Axiom", `${escape(nameOf(token))} returns to its true form.`);
}

remote("revertForm", async tokenUuid => {
  const token = fromUuidSync(tokenUuid);
  // The original form doesn't carry over effects put on the new one
  const effects = token?.actor?.effects.filter(e => ["branded", "axiom-stunned"].includes(bhFlag(e, "key"))).map(e => e.toObject()) ?? [];
  const original = await token?.actor?.revertOriginalForm({ renderSheet: false });
  // An unlinked creature comes back as a new token
  const actor = (original instanceof TokenDocument ? original.actor : original) ?? token?.actor;
  const missing = effects.filter(e => !actor.effects.some(o => bhFlag(o, "key") === e.flags[MODULE_ID].key));
  if ( missing.length ) await actor.createEmbeddedDocuments("ActiveEffect", missing);
});

afterUse(async workflow => {
  const { actor: hunter, item } = workflow;
  if ( !isBH(hunter) || (item?.system.identifier !== "mu-brand-axiom") || workflow.workflowOptions?.bloodHunter ) return;
  if ( checksSaves() ) for ( const token of workflow.failedSaves ?? [] ) await revert(hunter, item, token);
});

onHandSave(async ({ hunter, item, activity, token, saved, undo }) => {
  const { identifier } = item.system;
  if ( undo && (identifier === "mu-brand-axiom") ) await deleteEffects(ownEffects(token.actor, "axiom-stunned", hunter));
  if ( saved ) return;
  if ( identifier === "mu-brand-axiom" ) await revert(hunter, hunter.items.get(item.id), token);
  else if ( (identifier === "brand-of-tethering") && (activity?.name === "Tether") ) await staysPut(hunter, token);
});

/** A branded creature that takes another form has to save straight away. */
async function checkNewForm(tokenDocument) {
  const actor = tokenDocument?.actor;
  if ( !game.user.isActiveGM || !actor || !isTransformed(actor) ) return;
  const original = game.actors.get(actor.getFlag("dnd5e", "originalActor"));
  const brands = [...ownEffects(actor, "branded"), ...(original ? ownEffects(original, "branded") : [])];
  for ( const brand of brands ) {
    const hunter = hunterOf(brand);
    if ( !hasFeature(hunter, "mu-brand-axiom") ) continue;
    if ( !isBranded(actor, hunter) ) await actor.createEmbeddedDocuments("ActiveEffect", [brand.toObject()]);
    await asPlayerOf(hunter, "forceTrueForm", hunter.uuid, tokenDocument.uuid);
    break;
  }
}

remote("forceTrueForm", async (hunterUuid, tokenUuid) => {
  const token = fromUuidSync(tokenUuid)?.object;
  if ( token ) await forceTrueForm(fromUuidSync(hunterUuid), token);
});

// An unlinked token's own data changes; a linked one is pointed at a new actor
Hooks.on("updateActor", guarded("Brand of Axiom", async (actor, changes) => {
  if ( actor.isToken && changes.flags?.dnd5e?.isPolymorphed ) await checkNewForm(actor.token);
}));
Hooks.on("updateToken", guarded("Brand of Axiom", async (token, changes) => {
  if ( token.actorLink && ("actorId" in changes) ) await checkNewForm(token);
}));

/* -------------------------------------------- */
/*  Saves and attacks                           */
/* -------------------------------------------- */

const setMode = (details, mode, label) => {
  details[mode] = true;
  details.modifierTracker?.[mode].add(label);
  for ( const choice of Object.values(details.advantageByChoice ?? {}) ) choice.tracker?.[mode]?.add(label);
};

/** Whether failing a save against this activity would charm or frighten. */
function charmsOrFrightens(activity) {
  const effects = (activity?.effects ?? []).map(e => e.effect).filter(Boolean);
  if ( effects.some(e => e.statuses.has("charmed") || e.statuses.has("frightened")) ) return true;
  const text = (activity?.item?.system.description?.value ?? "").replace(/<[^>]*>/g, " ");
  return /\b(?:be(?:come)?s?|is|are|or) (?:\w+ )?(?:charmed|frightened)\b|\[\[?\/?(?:charmed|frightened)|&(?:amp;)?Reference\[(?:condition=)?(?:charmed|frightened)/i.test(text);
}

/** Warlock spells: anything cast with pact magic, or through a class feature such as a patron's Arcana. Not those of a wand or a species. */
function isWarlockSpell(item, actor) {
  if ( item?.type !== "spell" ) return false;
  if ( item.getFlag("dnd5e", "cachedFor") ) return item.system.linkedActivity?.item?.system.type?.value === "class";
  if ( ["pact", "atwill"].includes(item.system.method) ) return true;
  const casters = Object.values(actor.classes).filter(c => c.spellcasting && (c.spellcasting.progression !== "none"));
  return casters.length <= 1;
}

/** What the class changes about a creature's save against an activity. */
function saveModes(actor, activity, caster = activity?.actor) {
  const modes = {};
  if ( bhFlag(actor, "hardenedSoul") && charmsOrFrightens(activity) ) modes.advantage = "Hardened Soul";
  if ( isBH(caster) && hasFeature(caster, "ps-brand-sapping") && isBranded(actor, caster) && isWarlockSpell(activity?.item, caster) ) {
    modes.disadvantage = "Brand of the Sapping Scar";
  }
  return modes;
}

Hooks.on("midi-qol.preTargetSave", (target, workflow, details) => {
  if ( details.rollType && (details.rollType !== "save") ) return;
  const modes = saveModes(target.actor, workflow.saveActivity ?? workflow.activity, workflow.actor);
  for ( const [mode, label] of Object.entries(modes) ) setMode(details, mode, label);
});

// A save rolled with the button on a chat card, where Midi-QOL leaves it to the player to know about these
Hooks.on("dnd5e.preRollSavingThrowV2", config => {
  try {
    const id = config.event?.target?.closest?.("[data-message-id]")?.dataset.messageId;
    const activity = game.messages.get(id)?.getAssociatedActivity?.();
    if ( !activity || !config.subject ) return;
    for ( const mode of Object.keys(saveModes(config.subject, activity)) ) {
      config[mode] = true;
      for ( const roll of config.rolls ?? [] ) (roll.options ??= {})[mode] = true;
    }
  } catch(err) {
    report("Could not check the save", err);
  }
});

Hooks.on("midi-qol.preAttackRollConfig", workflow => {
  const actor = workflow?.actor;
  if ( !isBH(actor) || !bhFlag(actor, "brandVoracious") || !isHybrid(actor) ) return;
  const [target] = workflow.targets ?? [];
  if ( isBranded(target?.actor, actor) ) {
    workflow.attackRollModifierTracker?.advantage.add("Brand of the Voracious");
  }
});

