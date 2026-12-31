/**
 * Order of the Profane Soul: what each patron's Rite Focus does, Mystic Frenzy, and pact magic upkeep.
 */
import {
  BH_CLASS, MODES, MODULE_ID, afterAttackRoll, afterUse, aim, asPlayerOf, ask, attackWith, autoUse, beforeDamage, beforeUse, bhFlag, confirm,
  deleteEffects, distanceBetween, escape, feature, guarded, hasActiveRite, hasFeature, hemocraft, isBH, isCondition, isEnemy,
  midiConfig, nameOf, ownActivity, ownEffects, pause, pickCreatures, pickTarget, reactionTimeout, remote, report, restore, riteOn,
  sceneTokens, setting, struck, targets, tokenFor, turnKey, useActivity
} from "./core.js";
import { canReact, maledictSpent, onCursed } from "./curses.js";
import { rollHemocraftDie } from "./dice.js";
import { applyEffect, hasEffect } from "./effects.js";
import { hurtBy } from "./brand.js";
import { avoids } from "./saves.js";

const patron = (actor, slug) => feature(actor, `patron-${slug}`);
const alive = token => (token.actor?.system.attributes?.hp?.value ?? 0) > 0;

/* -------------------------------------------- */
/*  Used from the sheet                         */
/* -------------------------------------------- */

beforeUse(async activity => {
  if ( !isBH(activity.actor) || !bhFlag(activity, "needsRite") ) return;
  if ( !hasActiveRite(activity.actor) ) {
    ui.notifications.warn(`${activity.name} needs an active crimson rite.`);
    return false;
  }
  const { id } = feature(activity.actor, "blood-maledict") ?? {};
  if ( activity.consumption.targets.some(t => ["blood-maledict", id].includes(t.target)) && maledictSpent(activity.actor) ) return false;
});

beforeUse(async ({ actor, name }) => {
  if ( !isBH(actor) || (name !== "Genie's Flight") || !hasEffect(actor, "genie-flight") ) return;
  return confirm(name, "<p>You are already flying. Spend another use to start the time over?</p>");
});

beforeUse(async (activity, { token, config }) => {
  if ( !isBH(activity.actor) || (activity.name !== "Celestial Healing") || autoUse(config) ) return;
  const target = await pickTarget(token ?? tokenFor(activity.actor), config, {
    title: activity.name, question: "Who do you heal?", range: 60, friendly: true
  });
  if ( !target ) return false;
  aim(config, [target]);
});

afterUse(async workflow => {
  const { actor, activity } = workflow;
  if ( !isBH(actor) ) return;
  if ( activity?.name === "Genie's Flight" ) await applyEffect(actor, patron(actor, "genie"), "genie-flight", actor);
  else if ( activity?.name === "Halve Necrotic Damage" ) await applyEffect(actor, patron(actor, "undead"), "undead-ward", actor);
  // Not awaited: the attack has a card of its own
  else if ( activity?.name === "Frenzy Attack" ) attackWith(actor, "Mystic Frenzy", { at: (autoUse(workflow)?.at ?? []).map(uuid => fromUuidSync(uuid)?.object).filter(Boolean) });
});

/* -------------------------------------------- */
/*  Hitting with a rite weapon                  */
/* -------------------------------------------- */

afterUse(async workflow => {
  const hunter = workflow.actor;
  if ( !isBH(hunter) || !workflow.activity?.attack || !riteOn(workflow.item) ) return;

  const archfey = patron(hunter, "archfey");
  if ( archfey ) for ( const { actor } of hurtBy(workflow).filter(alive) ) {
    const revealed = isMarkedInvisible(actor) || ownEffects(actor, "archfey-glow").some(e => bhFlag(e, "revealed"));
    await applyEffect(hunter, archfey, "archfey-glow", actor, { flags: { revealed } });
  }

  const fathomless = patron(hunter, "fathomless");
  const [target] = struck(workflow).filter(alive);
  if ( fathomless && target ) {
    const turn = turnKey();
    if ( turn && (bhFlag(hunter, "graspTurn") === turn) ) return;
    const movement = target.actor.system.attributes?.movement ?? {};
    const changes = ["walk", "burrow", "climb", "fly", "swim"].filter(m => movement[m] > 0)
      .map(m => [`system.attributes.movement.${m}`, MODES.ADD, `-${Math.min(10, movement[m])}`]);
    if ( turn ) await hunter.setFlag(MODULE_ID, "graspTurn", turn);
    await applyEffect(hunter, fathomless, "fathomless-slow", target.actor, { changes });
  }
});

/** Invisible because someone set the condition on it, not because of an effect that would bring the condition back. */
function isMarkedInvisible(actor) {
  const causes = actor.effects.filter(e => !e.disabled && e.statuses.has("invisible"));
  return causes.length > 0 && causes.every(isCondition);
}

// The glow makes a creature immune to being invisible, which removes the condition. Give it back when the glow ends.
Hooks.on("deleteActiveEffect", guarded("The Archfey's glow ending", async (effect, options, userId) => {
  const actor = effect.parent;
  if ( (userId !== game.user.id) || !(actor instanceof Actor) || !bhFlag(effect, "revealed") ) return;
  // A new hit replaces the glow
  await pause(500);
  if ( hasEffect(actor, "archfey-glow") || actor.statuses.has("invisible") || !(actor.system.attributes?.hp?.value > 0) ) return;
  await actor.toggleStatusEffect("invisible", { active: true });
}));

/* -------------------------------------------- */
/*  Critical hits: the Great Old One            */
/* -------------------------------------------- */

afterUse(async workflow => {
  const hunter = workflow.actor;
  const item = isBH(hunter) ? patron(hunter, "great-old-one") : null;
  if ( !item || !workflow.isCritical || !workflow.activity?.attack || !hasActiveRite(hunter) ) return;
  const [target] = struck(workflow);
  if ( !target?.actor ) return;
  const mine = tokenFor(hunter);
  const near = sceneTokens().filter(t => (t !== target) && (t !== mine) && !t.document.hidden && alive(t) && (distanceBetween(t, target) <= 10));
  let chosen = [];
  if ( near.length ) {
    chosen = await pickCreatures("Rite Focus: The Great Old One", `${escape(nameOf(target))} is frightened of you. Who else within
      10 feet of it?`, near, { ok: "Frighten", ticked: t => isEnemy(mine, t) }) ?? [];
  }
  for ( const token of [target, ...chosen].filter(alive) ) await applyEffect(hunter, item, "goo-fright", token.actor);
});

/* -------------------------------------------- */
/*  Dropping a hostile creature: the Undying    */
/* -------------------------------------------- */

afterUse(async workflow => {
  const hunter = workflow.actor;
  if ( !isBH(hunter) || !patron(hunter, "undying") || !hasActiveRite(hunter) ) return;
  const mine = tokenFor(hunter);
  const dropped = hurtBy(workflow).filter(t => isEnemy(mine, t) && !alive(t)
    && (workflow.damageList ?? []).some(d => (d.targetUuid === t.document.uuid) && (d.oldHP > 0)));
  for ( const token of dropped ) {
    await rollHemocraftDie(hunter, "Rite Focus: The Undying", {
      subtitle: "Hit points regained", img: patron(hunter, "undying").img,
      remark: () => `${escape(nameOf(token))} drops to 0 hit points.`, use: n => restore(hunter, n)
    });
  }
});

/* -------------------------------------------- */
/*  Cursing a creature: the Hexblade            */
/* -------------------------------------------- */

onCursed(async (hunter, token) => {
  const item = patron(hunter, "hexblade");
  if ( !item || !hasActiveRite(hunter) ) return;
  const [curse] = ownEffects(token.actor, k => k.startsWith("curse-"), hunter)
    .sort((a, b) => (b._stats.createdTime ?? 0) - (a._stats.createdTime ?? 0));
  // The bonus lasts as long as the curse does. Curses that are over at once, such as Exorcist, leave nothing to use it on
  if ( curse ) await applyEffect(hunter, item, "hexblade-curse", token.actor, { expires: bhFlag(curse, "expires") });
});

/* -------------------------------------------- */
/*  Necrotic damage: the Undead                 */
/* -------------------------------------------- */

remote("offerWard", async (hunterUuid, content) => {
  const hunter = fromUuidSync(hunterUuid);
  const answer = await ask({
    title: "Rite Focus: The Undead", content, timeout: reactionTimeout(),
    buttons: [{ action: "yes", label: "Halve it" }, { action: "no", label: "Not now" }]
  });
  if ( answer !== "yes" ) return false;
  return !!await useActivity(ownActivity(patron(hunter, "undead"), "Halve Necrotic Damage"));
});

beforeDamage("Halving necrotic damage", async workflow => {
  const rolls = [...(workflow.damageRolls ?? []), ...(workflow.bonusDamageRolls ?? [])].filter(r => r.options?.type === "necrotic");
  const amount = rolls.reduce((sum, r) => sum + r.total, 0);
  if ( !amount || (setting("reactionPrompts", "useful") === "off") ) return;
  const { activity } = workflow;
  const hit = activity?.attack ? struck(workflow) : [...(workflow.targets ?? [])].filter(t => !avoids(workflow, t));
  for ( const token of hit ) {
    const hunter = token.actor;
    if ( !isBH(hunter) || !patron(hunter, "undead") || !hasActiveRite(hunter) || !canReact(hunter) || hasEffect(hunter, "undead-ward") ) continue;
    if ( hunter.system.traits.di.value.has("necrotic") ) continue;
    const used = await asPlayerOf(hunter, "offerWard", hunter.uuid, `<p>${escape(nameOf(workflow.token ?? token))} is about to deal
      <strong>${amount}</strong> necrotic damage to ${escape(nameOf(token))}. Use your reaction to halve it?</p>`);
    const end = Date.now() + 3000;
    while ( used && !hasEffect(hunter, "undead-ward") && (Date.now() < end) ) await new Promise(resolve => setTimeout(resolve, 25));
  }
});

Hooks.on("dnd5e.preCalculateDamage", (actor, damages, options) => {
  if ( (options.ignore === true) || !hasEffect(actor, "undead-ward") ) return;
  for ( const damage of damages ) if ( damage.type === "necrotic" ) damage.value /= 2;
});

Hooks.on("dnd5e.damageActor", guarded("Halving necrotic damage", async (actor, changes, options, userId) => {
  if ( (userId === game.user.id) && hasEffect(actor, "undead-ward") ) await deleteEffects(ownEffects(actor, "undead-ward"));
}));

/* -------------------------------------------- */
/*  Mystic Frenzy (7)                           */
/* -------------------------------------------- */

/** The turn each blood hunter was last asked in, as one cantrip can be several attacks. */
const frenzied = new Map();

function offerFrenzy(workflow) {
  const hunter = workflow.actor;
  const { item, activity } = workflow;
  if ( !isBH(hunter) || !hasFeature(hunter, "ps-mystic-frenzy") || (item?.type !== "spell") || (item.system.level !== 0) ) return;
  if ( (activity.activation?.type !== "action") || !game.combat?.started || (game.combat.combatant?.actor !== hunter) ) return;
  const spent = (midiConfig().enforceBonusActions !== "none") && globalThis.MidiQOL?.hasUsedBonusAction?.(hunter);
  if ( spent || (frenzied.get(hunter.uuid) === turnKey()) ) return;
  frenzied.set(hunter.uuid, turnKey());
  confirm("Mystic Frenzy", "<p>You cast a cantrip with your action. Make a weapon attack as a bonus action against who you have targeted?</p>",
    { yes: "Attack", no: "Not now" }).then(yes => {
    if ( !yes ) return;
    const at = targets().length ? targets() : [...workflow.targets].filter(alive);
    return useActivity(ownActivity(feature(hunter, "ps-mystic-frenzy"), "Frenzy Attack"), {
      targets: at, auto: { at: at.map(t => t.document.uuid) }
    });
  }).catch(err => report("Mystic Frenzy failed", err));
}

afterUse(offerFrenzy);
// Nothing more may come of a cantrip that missed, or that Midi-QOL doesn't check
afterAttackRoll("Mystic Frenzy", workflow => {
  if ( !workflow.hitTargets?.size || (midiConfig().autoCheckHit === "none") ) offerFrenzy(workflow);
});

/* -------------------------------------------- */
/*  Pact magic                                  */
/* -------------------------------------------- */

/** The system spends the pact slot for Revealed Arcana but casts at the spell's own level. A pact slot casts at the slot's. */
function castRevealed(activity, spell, usage, dialog) {
  const { actor } = activity;
  const pact = actor.system.spells?.pact;
  if ( !pact?.value ) {
    ui.notifications.warn("Revealed Arcana needs a pact magic slot, and you have none left. You regain them when you finish a short or long rest.");
    return false;
  }
  usage.spell = { ...usage.spell, slot: "pact" };
  usage.scaling = Math.max(0, pact.level - (spell?.system.level ?? 2));
  foundry.utils.setProperty(dialog, "options.display.scaling", false);
}

const isArcana = (activity, name) => isBH(activity?.actor) && (activity.name === name)
  && !!activity.item.system.identifier?.startsWith("patron-");
const isRevealed = activity => isArcana(activity, "Revealed Arcana");

// From the patron
Hooks.on("dnd5e.preUseLinkedSpell", (activity, usage, dialog) => {
  if ( isRevealed(activity) ) return castRevealed(activity, activity.cachedSpell, usage, dialog);
});
// From the spellbook
Hooks.on("dnd5e.preUseActivity", (activity, usage, dialog) => {
  const linked = activity.item?.type === "spell" ? activity.item.system.linkedActivity : null;
  if ( isRevealed(linked) && (activity.type !== "forward") && (usage.scaling !== false) ) return castRevealed(linked, activity.item, usage, dialog);
  // Unsealed Arcana uses no slot, so it is cast at the spell's own level. The system would take the level of the pact slots.
  if ( isArcana(linked, "Unsealed Arcana") ) usage.spell = { ...usage.spell, slot: `spell${activity.item.system.level}` };
});

// A new pact slot starts out unspent, so it can be used without resting first
const slotsBefore = new WeakMap();
Hooks.on("dnd5e.preAdvancementManagerComplete", manager => {
  const { value = 0, max = 0 } = manager.actor?.system.spells?.pact ?? {};
  if ( isBH(manager.clone) ) slotsBefore.set(manager, { value, max });
});
Hooks.on("dnd5e.advancementManagerComplete", guarded("Pact slots", async manager => {
  const before = slotsBefore.get(manager);
  const pact = manager.actor?.system.spells?.pact;
  if ( before && (pact?.max > before.max) ) {
    await manager.actor.update({ "system.spells.pact.value": Math.min(pact.max, before.value + (pact.max - before.max)) });
  }
  if ( before ) await matchCastingAbility(manager.actor);
}));

/** Warlock spells use the hemocraft ability, which can be Wisdom. */
export async function matchCastingAbility(actor) {
  const subclass = feature(actor, "profane-soul");
  if ( (subclass?.type !== "subclass") || !actor.isOwner ) return;
  const { ability } = hemocraft(actor);
  if ( subclass.system.spellcasting.ability !== ability ) await subclass.update({ "system.spellcasting.ability": ability });
  // What scrolls and the like are cast with, unless another class has a say in that
  const { spellcasting } = actor.system.attributes;
  if ( ["", null, "int", "wis"].includes(spellcasting) && (spellcasting !== ability)
    && Object.keys(actor.spellcastingClasses).every(id => id === BH_CLASS) ) {
    await actor.update({ "system.attributes.spellcasting": ability });
  }
}

const isAbilityChoice = item => ["hemocraft-intelligence", "variant-hemocraft-wisdom"].includes(item.system.identifier);
for ( const hook of ["createItem", "deleteItem"] ) {
  Hooks.on(hook, guarded("Hemocraft ability", async (item, options, userId) => {
    if ( (userId === game.user.id) && isAbilityChoice(item) && isBH(item.actor) ) await matchCastingAbility(item.actor);
  }));
}

