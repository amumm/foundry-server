/**
 * Blood curses: choosing and checking a target, putting the curse on it, and asking about the curses that are reactions.
 */
import {
  MODES, MODULE_ID, afterAttackRoll, afterUse, aim, asGM, asPlayerOf, ask, autoUse, beforeDamage, beforeUse, bhFlag, checksSaves, choose,
  confirm, cureEffects, damageRolled, dealDamage, deleteEffects, distanceBetween, escape, feature, guarded, hemocraft, isBH, isBloodless,
  isEnemy, isHelpless, lacksGM, list, midiConfig, named, nameOf, note, ownActivity, ownEffects, pause, pickCreatures, pickTarget, playerOf,
  reactionTimeout, remote, report, sayLine, sceneTokens, sees, setRollMode, setting, struck, targets, tokenFor, turnKey, updateEffect, useActivity
} from "./core.js";
import { applyEffect, hasEffect, hunterOf, onTurnStart } from "./effects.js";
import { rollHemocraftDie, sanguineReroll } from "./dice.js";
import { avoids, onHandSave, repeats } from "./saves.js";

const RANGE = 30;
const curseItem = (hunter, slug) => feature(hunter, `curse-${slug}`);
const maledictLeft = hunter => feature(hunter, "blood-maledict")?.system.uses?.value ?? 0;

/** Tells the player when they have no use of Blood Maledict to spend. */
export function maledictSpent(hunter) {
  if ( maledictLeft(hunter) > 0 ) return false;
  ui.notifications.warn("You have no uses of Blood Maledict left. They come back when you finish a short or long rest.");
  return true;
}
const actorOf = token => token?.actor;
const signed = n => (n >= 0 ? `+${n}` : `${n}`);

/** The effects each curse puts on its target. Those of Binding are for a failed save, and Howl has steps of its own. */
const EFFECTS = {
  binding: { normal: ["curse-binding"], amplified: ["curse-binding-amplified"] },
  anxious: { normal: ["curse-anxious"], amplified: ["curse-anxious", "curse-anxious-amplified"] },
  "bloated-agony": { normal: ["curse-bloated-agony"], amplified: ["curse-bloated-agony-amplified"] },
  corrosion: { normal: ["curse-corrosion"], amplified: ["curse-corrosion-amplified"] },
  marked: { normal: ["curse-marked"], amplified: ["curse-marked", "curse-marked-amplified"] },
  "muddled-mind": { normal: ["curse-muddled-mind"], amplified: ["curse-muddled-mind-amplified"] },
  "soul-eater": { normal: ["curse-soul-eater"], amplified: ["curse-soul-eater"] }
};

const cursed = [];
/** Run after a blood hunter's curse lands: fn(hunter, targetToken, {slug, amplified}). */
export const onCursed = fn => cursed.push(fn);

/* -------------------------------------------- */
/*  Reactions                                   */
/* -------------------------------------------- */

const inFight = () => (game.combat?.started ? game.combat.id : null);

/** How long a reaction stays spent: until the blood hunter's own turn, or the next round for one with no turn in the fight. */
function reactionSpan(hunter) {
  if ( !inFight() ) return null;
  return game.combat.combatants.some(c => c.actor === hunter) ? inFight() : `${inFight()}:${game.combat.round}`;
}

/** Midi-QOL tracks reactions only when it is told to enforce them, so blood curses keep their own count as well. */
export function canReact(hunter) {
  if ( isHelpless(hunter) ) return false;
  if ( inFight() && (bhFlag(hunter, "reactionUsed") === reactionSpan(hunter)) ) return false;
  return (midiConfig().enforceReactions === "none") || !globalThis.MidiQOL?.hasUsedReaction?.(hunter);
}

export async function markReaction(hunter) {
  if ( inFight() ) await hunter.setFlag(MODULE_ID, "reactionUsed", reactionSpan(hunter));
}

onTurnStart(async actor => {
  if ( isBH(actor) && bhFlag(actor, "reactionUsed") ) await actor.unsetFlag(MODULE_ID, "reactionUsed");
});

// Curses and other reactions used from the sheet, or offered by Midi-QOL, count too
afterUse(async workflow => {
  if ( isBH(workflow.actor) && (workflow.activity?.activation?.type === "reaction") && !autoUse(workflow)?.prompted ) {
    await markReaction(workflow.actor);
  }
});

/** Blood hunters who could use one of these curses on a creature right now. */
function huntersNear(token, slugs, { range = RANGE, sight = true } = {}) {
  if ( (setting("reactionPrompts", "useful") === "off") || (!game.users.activeGM && !token.actor.isOwner) ) return [];
  return sceneTokens().filter(t => (t !== token) && isBH(t.actor) && slugs.some(s => curseItem(t.actor, s))
    && (maledictLeft(t.actor) > 0) && canReact(t.actor) && (distanceBetween(t, token) <= range) && (!sight || sees(t, token)));
}

/** Whether a curse works on a creature without being amplified. */
const affects = (hunter, target) => !isBloodless(target) || !!bhFlag(hunter, "curseSpecialist");

/** Ask a blood hunter's player whether to use a reaction curse, and use it there if so. */
remote("offerCurses", async (hunterUuid, tokenUuid, { content, options, auto = {} }) => {
  const hunter = fromUuidSync(hunterUuid);
  const token = fromUuidSync(tokenUuid)?.object;
  if ( !token ) return null;
  const { die } = hemocraft(hunter);
  const answer = await ask({
    title: "Blood Curse",
    content: `${content}<p class="hint">Blood Maledict: ${maledictLeft(hunter)} left. Amplifying costs ${die} hit points.</p>`,
    timeout: reactionTimeout(),
    buttons: [
      ...options.map((o, i) => ({ action: `pick${i}`, label: o.label })),
      { action: "no", label: "Not now" }
    ]
  });
  if ( !answer?.startsWith("pick") ) return null;
  const { slug, amplified } = options[Number(answer.slice(4))];
  const item = curseItem(hunter, slug);
  const activity = ownActivity(item, amplified ? "Amplified" : "Invoke");
  const decided = (slug === "fallen-puppet") ? await decide(slug, hunter, token, amplified) : {};
  if ( !decided ) return null;
  const workflow = await useActivity(activity, {
    targets: (slug === "soul-eater") ? [] : [token], auto: { ...auto, ...decided, prompted: true }
  });
  if ( !workflow ) return null;
  await markReaction(hunter);
  return { slug, amplified, die: autoUse(workflow)?.die ?? null };
});

const offerCurses = (hunter, token, data) => asPlayerOf(hunter, "offerCurses", hunter.uuid, token.document.uuid, data);

// These are asked about by this module, at the moment they matter
Hooks.on("midi-qol.ReactionFilter", (reactions, options, trigger, uuids) => {
  for ( let i = reactions.length - 1; i >= 0; i-- ) {
    if ( !bhFlag(reactions[i], "curse") && !bhFlag(reactions[i], "ownPrompt") ) continue;
    const at = uuids?.indexOf(reactions[i].uuid) ?? -1;
    if ( at >= 0 ) uuids.splice(at, 1);
    reactions.splice(i, 1);
  }
});

/* -------------------------------------------- */
/*  Before a curse is spent                     */
/* -------------------------------------------- */

const afflictions = actor => actor.effects.filter(e => !e.disabled
  && (["charmed", "frightened"].some(s => e.statuses.has(s)) || /possess|dominat|charm|fright/i.test(e.name)));
const ailment = actor => named(afflictions(actor)).join(", ").toLowerCase();
const isConcentrating = actor => actor.statuses.has("concentrating") || !!actor.concentration?.effects?.size;

/** What stops each curse from doing anything to this target. */
const OBSTACLES = {
  binding: (target, amplified) => (!amplified && (["huge", "grg"].includes(target.system.traits?.size))
    ? "is too big. Only the amplified curse works on creatures larger than Large." : null),
  "muddled-mind": target => (isConcentrating(target) ? null : "isn't concentrating on anything."),
  exorcist: target => (afflictions(target).length ? null : "isn't charmed, frightened or possessed by anything the game knows about."),
  eyeless: target => (target.system.traits?.ci?.value.has("blinded") ? "can't be blinded, so this curse does nothing to it." : null),
  corrosion: target => (target.system.traits?.ci?.value.has("poisoned") ? "is immune to being poisoned." : null),
  "fallen-puppet": target => ((target.system.attributes?.hp?.value > 0) ? "is still standing. This curse works on a creature that drops to 0 hit points." : null)
};

/** Creatures that each curse is most likely meant for, and how to ask. The rest go on whoever is targeted. */
const AIMS = {
  exorcist: { question: "Who do you free?", friendly: true, need: ailment },
  "fallen-puppet": { question: "Who rises for one last attack?", need: actor => ((actor.system.attributes?.hp?.value === 0) ? "at 0 hit points" : "") }
};

/** Curses whose amplified version is an effect of its own, which takes the place of the plain one. */
const isStronger = key => key.endsWith("-amplified");
const replaces = slug => {
  const { normal, amplified } = EFFECTS[slug] ?? { normal: [], amplified: [] };
  return amplified.some(isStronger) ? normal.filter(key => !amplified.includes(key)) : [];
};

const spentSlot = hunter => {
  const { value = 0, max = 0 } = hunter.system.spells?.pact ?? {};
  return value < max;
};
const canAmplifySoulEater = item => (ownActivity(item, "Amplified")?.uses.value ?? 1) > 0;

/**
 * What a curse needs to know that its player decides. Asked before anything is spent, so that closing the window costs nothing.
 * Resolves to null if they back out.
 */
async function decide(slug, hunter, token, amplified) {
  if ( slug === "exposure" ) {
    const types = await pickDamageTypes(amplified);
    return types?.length ? { types } : null;
  }
  if ( slug === "fallen-puppet" ) {
    const puppet = await planPuppet(hunter, token, amplified);
    return puppet && { puppet };
  }
  if ( (slug === "exorcist") && amplified ) {
    const culprit = await findCulprit(hunter, token);
    return (culprit === null) ? null : { culprit };
  }
  return {};
}

beforeUse(async (activity, { token, config, workflow }) => {
  const slug = bhFlag(activity, "curse");
  const hunter = activity.actor;
  if ( !slug || !isBH(hunter) || autoUse(config) ) return;
  const amplified = bhFlag(activity, "amplified");
  if ( maledictSpent(hunter) ) return false;
  if ( slug === "soul-eater" ) {
    if ( !amplified ) return;
    if ( !canAmplifySoulEater(activity.item) ) {
      ui.notifications.warn("You have already amplified this curse. You can again after a long rest.");
      return false;
    }
    return spentSlot(hunter) || confirm(activity.item.name, `<p>You haven't spent a pact magic slot, so there is none to regain and
      amplifying adds nothing. Amplify it anyway?</p>`);
  }
  token ??= tokenFor(hunter);
  if ( slug === "howl" ) return aimHowl(hunter, token, config, amplified);

  const target = await pickTarget(token, config, {
    title: activity.item.name, question: "Who do you curse?", range: RANGE, ...(AIMS[slug] ?? {})
  });
  if ( !target || lacksGM([target]) ) return false;
  aim(config, [target]);

  const name = escape(nameOf(target));
  const problems = [];
  const distance = Math.round(distanceBetween(token, target));
  if ( token && (distance > RANGE) ) {
    const tooFar = `is ${distance} feet away and curses reach ${RANGE} feet.`;
    // Midi-QOL is set to refuse it, so there is nothing to ask
    if ( (midiConfig().optionalRules?.checkRange ?? "none") !== "none" ) {
      ui.notifications.warn(`${nameOf(target)} ${tooFar}`);
      return false;
    }
    problems.push(`${name} ${tooFar}`);
  }
  const obstacle = OBSTACLES[slug]?.(target.actor, amplified);
  if ( obstacle ) problems.push(`${name} ${obstacle}`);
  if ( !amplified && replaces(slug).length && EFFECTS[slug].amplified.some(key => hasEffect(target.actor, key, hunter)) ) {
    problems.push(`${name} is already under your amplified curse, which does more than this one.`);
  }
  const bloodless = !amplified && !affects(hunter, target.actor);
  if ( bloodless ) problems.push(`${name} has no blood, so only an amplified curse works on it.`);

  if ( problems.length ) {
    const canAmplify = !amplified && (bloodless || (slug === "binding"));
    const answer = await ask({
      title: activity.item.name,
      content: list(problems),
      buttons: [
        ...(canAmplify ? [{ action: "amplify", label: `Amplify it (${hemocraft(hunter).die} hit points)` }] : []),
        { action: "no", label: "Cancel" },
        { action: "yes", label: "Curse it anyway" }
      ]
    });
    if ( answer === "amplify" ) {
      const other = ownActivity(hunter.items.get(activity.item.id), "Amplified");
      const auto = await decide(slug, hunter, target, true);
      if ( auto ) useActivity(other, { targets: [target], auto: { checked: true, ...auto } })
        .catch(err => report("Amplifying a curse failed", err));
      return false;
    }
    if ( answer !== "yes" ) return false;
  }

  const decided = await decide(slug, hunter, target, amplified);
  if ( !decided ) return false;
  note(workflow, decided);
});

/**
 * Howl at every enemy in range who can hear it. Asks when there are neutral bystanders, or when only some of the enemies are
 * targeted: those can be the player's choice or left over from an attack, and one alone is usually whoever was attacked last.
 */
async function aimHowl(hunter, token, config, amplified) {
  const reach = amplified ? 60 : RANGE;
  const inReach = t => (t !== token) && (distanceBetween(token, t) <= reach) && !hasEffect(t.actor, "curse-howl-immune", hunter)
    && !t.actor.statuses.has("deafened") && (t.actor.system.attributes?.hp?.value > 0)
    && (amplified || affects(hunter, t.actor));
  const chosen = targets().filter(t => t !== token);
  const around = sceneTokens().filter(t => isEnemy(token, t) && !t.document.hidden && inReach(t));
  let heard = chosen.length ? chosen.filter(inReach) : around;
  const isNeutral = t => t.document.disposition === CONST.TOKEN_DISPOSITIONS.NEUTRAL;
  const missed = around.filter(t => !chosen.includes(t) && !isNeutral(t));
  if ( chosen.length ? missed.length : around.some(isNeutral) ) {
    heard = await pickCreatures("Blood Curse of the Howl", "Who has to save against the howl?", [...new Set([...heard, ...around])], {
      ok: "Howl", ticked: t => chosen.includes(t) || ((chosen.length < 2) && !isNeutral(t))
    });
    if ( !heard?.length ) return false;
  }
  if ( !heard.length ) {
    ui.notifications.warn(`No ${chosen.length ? "targeted creature" : "enemy"} within ${reach} feet can be affected by the howl.`);
    return false;
  }
  if ( lacksGM(heard) ) return false;
  aim(config, heard);
}

/** Midi-QOL lists these among the damage types, but nothing deals or resists them. */
const NOT_DAMAGE = ["none", "midi-none", "vitality"];

async function pickDamageTypes(amplified) {
  const rows = Object.entries(CONFIG.DND5E.damageTypes).filter(([key, t]) => !t.isPseudo && !NOT_DAMAGE.includes(key))
    .map(([key, { label }]) => `<label class="checkbox"><input type="checkbox" name="${key}"> ${label}</label>`).join("");
  const picked = await foundry.applications.api.DialogV2.input({
    window: { title: "Blood Curse of Exposure", icon: "fa-solid fa-droplet" },
    classes: ["blood-hunter-ask"],
    position: { width: 420 },
    content: `<p>Which damage types did the attack or spell deal? The target's ${amplified ? "immunity" : "resistance"} to
      them is taken away.</p><div class="blood-hunter-grid">${rows}</div>`,
    ok: { label: "Expose" },
    rejectClose: false
  });
  return picked ? Object.keys(picked).filter(key => picked[key]) : null;
}

/* -------------------------------------------- */
/*  When a curse lands                          */
/* -------------------------------------------- */

afterUse(async workflow => {
  const activity = workflow.activity;
  const slug = bhFlag(activity, "curse");
  const hunter = workflow.actor;
  if ( !slug || !isBH(hunter) ) return;
  const amplified = bhFlag(activity, "amplified");
  const item = hunter.items.get(workflow.item.id);
  const auto = autoUse(workflow) ?? {};
  const hit = [...(workflow.targets ?? [])].filter(actorOf);

  // The rest waits for the saves to be rolled
  const isSave = activity.type === "save";
  if ( isSave && !checksSaves() ) return;
  // A creature that saved isn't cursed
  const landed = isSave ? hit.filter(t => workflow.failedSaves?.has(t)) : hit;

  for ( const token of landed ) await afflict(hunter, item, slug, amplified, token, { unlessThere: isSave && appliesEffects() });
  await SPECIAL[slug]?.({ hunter, item, amplified, workflow, auto, token: hit[0], tokens: hit });
  if ( slug === "soul-eater" ) return;
  for ( const token of landed ) await curseLanded(hunter, token, { slug, amplified });
});

async function curseLanded(hunter, token, details) {
  if ( token.actor !== hunter ) for ( const fn of cursed ) await fn(hunter, token, details);
}

/** Whether Midi-QOL puts the effects of a save on creatures that fail. */
const appliesEffects = () => midiConfig().autoItemEffects !== "off";

/** Put a curse's effects on a creature. */
async function afflict(hunter, item, slug, amplified, token, { unlessThere = false } = {}) {
  for ( const key of EFFECTS[slug]?.[amplified ? "amplified" : "normal"] ?? [] ) {
    if ( !unlessThere || !hasEffect(token.actor, key, hunter) ) await applyEffect(hunter, item, key, token.actor);
  }
  if ( amplified ) for ( const key of replaces(slug) ) await deleteEffects(ownEffects(token.actor, key, hunter));
}

/** What a howl does to a creature, given what it rolled. */
async function howlAt(hunter, item, token, total, saved, dc) {
  const { actor } = token;
  if ( saved ) return applyEffect(hunter, item, "curse-howl-immune", actor);
  if ( actor.system.traits?.ci?.value.has("frightened") ) return;
  if ( !hasEffect(actor, "curse-howl", hunter) || !appliesEffects() ) await applyEffect(hunter, item, "curse-howl", actor);
  // Stunned only while frightened
  if ( (dc - total) >= 5 ) await applyEffect(hunter, item, "curse-howl-stunned", actor);
}

const SPECIAL = {
  async howl({ hunter, item, workflow }) {
    const { dc } = hemocraft(hunter);
    for ( const { target, rollTotal } of workflow.saveDisplayData ?? [] ) {
      if ( target?.actor ) await howlAt(hunter, item, target, Number(rollTotal), !!workflow.saves?.has(target), dc);
    }
  },

  async exorcist({ hunter, item, amplified, auto, token }) {
    if ( !token ) return;
    const removed = afflictions(token.actor);
    const names = named(removed);
    await cureEffects(removed);
    await sayLine(hunter, item.name, names.length
      ? `${escape(nameOf(token))} is freed from ${names.join(", ")}.`
      : `${escape(nameOf(token))} is no longer charmed, frightened or possessed.`);
    if ( amplified && auto.culprit ) await backlash(hunter, item, fromUuidSync(auto.culprit)?.object);
  },

  async exposure({ hunter, item, amplified, auto, token }) {
    if ( token && auto.types?.length ) await expose(hunter, item, token, auto.types, amplified);
  },

  async eyeless({ hunter, item, amplified, workflow, auto, token }) {
    const name = token ? escape(nameOf(token)) : "the creature";
    const die = await rollHemocraftDie(hunter, item.name, { flavor: n => `Subtract ${n} from ${name}'s attack roll.` });
    note(workflow, { die });
    if ( amplified && token ) await applyEffect(hunter, item, "curse-eyeless", token.actor);
  },

  async "fallen-puppet"({ hunter, amplified, auto, token }) {
    // Not awaited: the attack has a card, and questions, of its own
    if ( token && auto.puppet ) asGM("puppetAttack", hunter.uuid, token.document.uuid, { ...auto.puppet, amplified })
      .catch(err => report("Fallen Puppet failed", err));
  },

  async "soul-eater"({ hunter, item, amplified }) {
    if ( !amplified || !spentSlot(hunter) ) return;
    await hunter.update({ "system.spells.pact.value": hunter.system.spells.pact.value + 1 });
    await sayLine(hunter, item.name, `${escape(hunter.name)} regains a pact magic spell slot.`);
  }
};

/* -------------------------------------------- */
/*  Saves rolled by hand                        */
/* -------------------------------------------- */

onHandSave(async ({ card, hunter, item, activity, token, total, dc, saved, undo }) => {
  const own = hunter.items.get(item.id);
  const { actor } = token;
  const slug = bhFlag(activity, "curse");
  const lift = test => deleteEffects(ownEffects(actor, test, hunter));

  if ( slug === "howl" ) {
    if ( undo ) await lift(key => ["curse-howl", "curse-howl-stunned"].includes(key));
    else if ( !saved ) await lift("curse-howl-immune");
    await howlAt(hunter, own, token, total, saved, dc);
  }
  else if ( slug === "binding" ) {
    if ( !saved ) await afflict(hunter, own, slug, bhFlag(activity, "amplified"), token);
    else if ( undo ) await lift(key => EFFECTS.binding.normal.includes(key) || EFFECTS.binding.amplified.includes(key));
  }
  else if ( (activity?.name === "Backlash") && (item.system.identifier === "curse-exorcist") ) {
    if ( !saved ) await applyEffect(hunter, own, "curse-exorcist-backlash", actor);
    else if ( undo ) await lift("curse-exorcist-backlash");
  }
  else {
    const curses = ownEffects(actor, (key, effect) => key.startsWith("curse-") && repeats(effect, item), hunter);
    if ( !curses.length ) return;
    if ( saved ) {
      await deleteEffects(curses);
      await sayLine(hunter, item.name, `${escape(nameOf(token))} makes the save, and the curse ends.`);
    }
    // Midi-QOL rolls the damage and then neither deals it nor leaves a button for it, if it is set to deal damage but not check saves
    else if ( (midiConfig().autoApplyDamage !== "none") && curses.some(e => bhFlag(e, "key") === "curse-corrosion-amplified") ) {
      await dealDamage(hunter, token, card.flags["midi-qol"]?.damageTotal ?? "4d6", "necrotic", item.name);
    }
  }
});

/** The GM can also put the effects there from the card, so what a curse sets off waits for them to appear. */
Hooks.on("createActiveEffect", guarded("A curse landing", async effect => {
  if ( checksSaves() || !game.user.isActiveGM || !(effect.parent instanceof Actor) ) return;
  const key = bhFlag(effect, "key") ?? "";
  const slug = ["binding", "howl"].find(s => key.replace(/-amplified$/, "") === `curse-${s}`);
  const hunter = slug ? hunterOf(effect) : null;
  const token = tokenFor(effect.parent);
  if ( hunter && token ) await curseLanded(hunter, token, { slug });
}));

/** What hangs on a curse ends with it: the stun of a howl, and the Hexblade's extra damage. */
Hooks.on("deleteActiveEffect", guarded("A curse ending", async (effect, options, userId) => {
  const actor = effect.parent;
  const key = bhFlag(effect, "key") ?? "";
  if ( (userId !== game.user.id) || !(actor instanceof Actor) || !key.startsWith("curse-") ) return;
  // The curse may be getting replaced by a new copy, or everything may be ending together
  await pause(250);
  const source = bhFlag(effect, "source");
  const theirs = actor.effects.filter(e => bhFlag(e, "source") === source);
  const has = test => theirs.some(e => test(bhFlag(e, "key") ?? ""));
  const over = theirs.filter(e => ((bhFlag(e, "key") === "curse-howl-stunned") && !has(k => k === "curse-howl"))
    || ((bhFlag(e, "key") === "hexblade-curse") && !has(k => k.startsWith("curse-") && (k !== "curse-howl-immune"))));
  await deleteEffects(over);
}));

/* -------------------------------------------- */
/*  Exorcist: Backlash                          */
/* -------------------------------------------- */

/** The creature an effect came from. */
function sourceOf(effect) {
  let doc = fromUuidSync(bhFlag(effect, "source") ?? effect.origin ?? "", { strict: false });
  while ( doc && !(doc instanceof Actor) ) doc = doc.actor ?? doc.parent;
  return doc ?? null;
}

/** Who the backlash is for: a token's uuid, "" for nobody here, or null if the player closed the question. */
async function findCulprit(hunter, freed) {
  const sources = afflictions(freed.actor).map(sourceOf).filter(Boolean);
  const found = [...new Set(sources)].map(tokenFor).filter(t => t && (t !== freed));
  const options = found.length ? found : sceneTokens().filter(t => (t !== freed) && (t.actor !== hunter) && !t.document.hidden);
  const id = await choose("Exorcist: Backlash", `<p>Who had charmed, frightened or possessed ${escape(nameOf(freed))}?</p>`,
    [...options.map(t => ({ value: t.id, label: escape(nameOf(t)) })), ...(found.length ? [] : [{ value: "", label: "Nobody here" }])]);
  return id ? options.find(t => t.id === id).document.uuid : id;
}

async function backlash(hunter, item, culprit) {
  if ( !culprit ) return;
  const activity = ownActivity(item, "Backlash");
  const workflow = await useActivity(activity, { targets: [culprit] });
  if ( !workflow || !checksSaves() ) return;
  for ( const { actor } of workflow.failedSaves ?? [] ) {
    if ( !hasEffect(actor, "curse-exorcist-backlash", hunter) || !appliesEffects() ) {
      await applyEffect(hunter, item, "curse-exorcist-backlash", actor);
    }
  }
}

/* -------------------------------------------- */
/*  Exposure                                    */
/* -------------------------------------------- */

/** Take resistance away, or turn immunity into resistance. High priority, so it comes after what gave them. */
async function expose(hunter, item, token, types, amplified) {
  const name = escape(nameOf(token));
  if ( amplified ) types = types.filter(t => token.actor.system.traits?.di?.value.has(t));
  if ( !types.length ) return sayLine(hunter, item.name, `${name} isn't immune to any of that damage, so nothing changes.`);
  const labels = types.map(t => CONFIG.DND5E.damageTypes[t]?.label ?? t).join(", ");
  const changes = types.flatMap(t => (amplified
    ? [["system.traits.di.value", MODES.ADD, `-${t}`, 90], ["system.traits.dr.value", MODES.ADD, t, 90]]
    : [["system.traits.dr.value", MODES.ADD, `-${t}`, 100]]));
  // Weapons that got through the immunity, such as magical or silvered ones, get through the resistance too
  if ( amplified && types.some(t => PHYSICAL.includes(t)) ) {
    for ( const property of token.actor.system.traits.di.bypasses ?? [] ) changes.push(["system.traits.dr.bypasses", MODES.ADD, property, 90]);
  }
  await applyEffect(hunter, item, amplified ? "curse-exposure-amplified" : "curse-exposure", token.actor, {
    changes, flags: { types }, name: amplified ? `Exposure (${labels} immunity)` : `Exposure (${labels})`
  });
  await sayLine(hunter, item.name, amplified
    ? `${name}'s immunity to ${labels} damage becomes resistance.`
    : `${name} loses resistance to ${labels} damage.`);
}

const PHYSICAL = ["bludgeoning", "piercing", "slashing"];

/** Damage types in a workflow that a creature's resistance or immunity will reduce. */
function shrugsOff(actor, rolls, trait) {
  const { value, bypasses } = actor.system.traits?.[trait] ?? {};
  const types = new Set();
  for ( const roll of rolls ) {
    const type = roll.options?.type;
    if ( !value?.has(type) || !(roll.total > 0) ) continue;
    const properties = new Set(roll.options.properties ?? []);
    if ( PHYSICAL.includes(type) && [...(bypasses ?? [])].some(p => properties.has(p)) ) continue;
    types.add(type);
  }
  return [...types];
}

const until = async (test, ms = 3000) => {
  const end = Date.now() + ms;
  while ( !test() && (Date.now() < end) ) await new Promise(resolve => setTimeout(resolve, 25));
  return test();
};

beforeDamage("Curse of Exposure", async workflow => {
  const { activity, item } = workflow;
  if ( !damageRolled(workflow) || !(activity?.attack || (item?.type === "spell")) ) return;
  const rolls = [...(workflow.damageRolls ?? []), ...(workflow.bonusDamageRolls ?? [])];
  const hit = activity.attack ? struck(workflow) : [...(workflow.targets ?? [])].filter(t => !avoids(workflow, t));
  for ( const token of hit ) {
    if ( !token.actor ) continue;
    for ( const near of huntersNear(token, ["exposure"]) ) {
      const hunter = near.actor;
      if ( !isEnemy(near, token) ) continue;
      const resisted = affects(hunter, token.actor) ? shrugsOff(token.actor, rolls, "dr") : [];
      const immune = shrugsOff(token.actor, rolls, "di");
      const label = types => types.map(t => CONFIG.DND5E.damageTypes[t]?.label ?? t).join(", ");
      const options = [];
      if ( resisted.length ) options.push({ slug: "exposure", amplified: false, label: "Expose it" });
      if ( immune.length ) options.push({ slug: "exposure", amplified: true, label: "Expose it (Amplified)" });
      if ( !options.length ) continue;
      const lines = [];
      if ( resisted.length ) lines.push(`resists ${label(resisted)} damage`);
      if ( immune.length ) lines.push(`is immune to ${label(immune)} damage`);
      const used = await offerCurses(hunter, token, {
        content: `<p><strong>${escape(nameOf(token))}</strong> is about to take damage from ${escape(item?.name ?? "an attack")}, but
          it ${lines.join(" and ")}. Use your reaction for the Blood Curse of Exposure?</p>`,
        options,
        auto: { types: [...new Set(rolls.map(r => r.options?.type).filter(Boolean))] }
      });
      if ( !used ) continue;
      await until(() => hasEffect(token.actor, used.amplified ? "curse-exposure-amplified" : "curse-exposure", hunter));
      break;
    }
  }
});

/* -------------------------------------------- */
/*  Eyeless                                     */
/* -------------------------------------------- */

Hooks.on("midi-qol.preCheckHits", guarded("Curse of the Eyeless", async workflow => {
  const token = workflow.token ?? tokenFor(workflow.actor);
  if ( !token?.actor || !workflow.attackRoll || token.actor.system.traits?.ci?.value.has("blinded") ) return;
  if ( workflow.workflowOptions?.bloodHunterPuppet ) return;
  const always = setting("reactionPrompts", "useful") === "always";
  const natural = workflow.attackRoll.dice.find(d => d.faces === 20)?.total;
  if ( !always && [1, 20].includes(natural) ) return;
  const hits = penalty => [...workflow.targets].filter(t => (workflow.attackRoll.total - penalty)
    >= (t.actor?.system.attributes?.ac?.value ?? Infinity));

  for ( const near of huntersNear(token, ["eyeless"]) ) {
    const hunter = near.actor;
    if ( !isEnemy(near, token) || hasEffect(token.actor, "curse-eyeless") ) continue;
    const { die, faces } = hemocraft(hunter);
    if ( !always && (hits(faces).length >= hits(0).length) ) continue;
    const options = [];
    if ( affects(hunter, token.actor) ) options.push({ slug: "eyeless", amplified: false, label: `Subtract ${die}` });
    options.push({ slug: "eyeless", amplified: true, label: `Subtract ${die} from all its attacks this turn (Amplified)` });
    const victims = [...workflow.targets].map(t => escape(nameOf(t))).join(", ") || "someone";
    const used = await offerCurses(hunter, token, {
      content: `<p><strong>${escape(nameOf(token))}</strong> attacks ${victims} with ${escape(workflow.item?.name ?? "an attack")}. Use
        your reaction for the Blood Curse of the Eyeless?</p>`,
      options
    });
    if ( !used?.die ) continue;
    const penalty = await new Roll(`-${used.die}[Eyeless]`).evaluate();
    await workflow.setAttackRoll(MidiQOL.addRollTo(workflow.attackRoll, penalty));
  }
}));

/** The amplified curse rolls its die inside every later attack. Sanguine Mastery can reroll those as well. */
Hooks.on("midi-qol.preCheckHits", guarded("Rerolling Eyeless", async workflow => {
  const [effect] = ownEffects(workflow.actor, "curse-eyeless");
  const hunter = effect ? hunterOf(effect) : null;
  const die = hunter ? workflow.attackRoll?.dice.find(d => (d.flavor === "Eyeless") && (d.total > 0)) : null;
  if ( !die || (setting("reactionPrompts", "useful") === "off") ) return;
  const hits = more => [...workflow.targets].filter(t => (workflow.attackRoll.total - more)
    >= (t.actor?.system.attributes?.ac?.value ?? Infinity)).length;
  if ( hits(die.faces - die.total) >= hits(0) ) return;
  const again = await sanguineReroll(hunter, {
    title: `Eyeless against ${escape(nameOf(workflow.token))}`, value: die.total, faces: die.faces, wantHigh: true
  });
  if ( !(again > die.total) ) return;
  const more = await new Roll(`-${again - die.total}[Eyeless reroll]`).evaluate();
  await workflow.setAttackRoll(MidiQOL.addRollTo(workflow.attackRoll, more));
}));

/* -------------------------------------------- */
/*  Fallen Puppet and Soul Eater                */
/* -------------------------------------------- */

// Each user is asked for the blood hunters they play, on their own screen, so it doesn't matter which scene the GM is looking at
Hooks.on("updateActor", guarded("A creature dropping to 0", async (actor, changes, options) => {
  if ( foundry.utils.getProperty(changes, "system.attributes.hp.value") !== 0 ) return;
  if ( options.dnd5e?.hp && !(options.dnd5e.hp.value > 0) ) return;
  const token = tokenFor(actor);
  if ( !token ) return;
  const type = actor.system.details?.type?.value;

  for ( const near of huntersNear(token, ["fallen-puppet", "soul-eater"], { sight: false }) ) {
    const hunter = near.actor;
    if ( playerOf(hunter) !== game.user ) continue;
    const works = affects(hunter, actor);
    const options = [];
    if ( curseItem(hunter, "fallen-puppet") && attacksOf(actor).length && sees(near, token) ) {
      if ( works ) options.push({ slug: "fallen-puppet", amplified: false, label: "Fallen Puppet: make it attack" });
      options.push({
        slug: "fallen-puppet", amplified: true,
        label: `Fallen Puppet (Amplified): move it, ${signed(Math.max(1, hemocraft(hunter).mod))} to hit`
      });
    }
    const soulEater = curseItem(hunter, "soul-eater");
    if ( soulEater && !["construct", "undead"].includes(type) ) {
      if ( works ) options.push({ slug: "soul-eater", amplified: false, label: "Soul Eater: advantage and resistance" });
      if ( canAmplifySoulEater(soulEater) && spentSlot(hunter) ) {
        options.push({ slug: "soul-eater", amplified: true, label: "Soul Eater (Amplified): also regain a spell slot" });
      }
    }
    if ( !options.length ) continue;
    const used = await offerCurses(hunter, token, {
      content: `<p><strong>${escape(nameOf(token))}</strong> drops to 0 hit points. Use your reaction?</p>`, options
    });
    if ( used?.slug === "fallen-puppet" ) break;
  }
}));

const isUsedUp = ({ item, consumption }) => !!item.system.uses?.max && !(item.system.uses.value > 0)
  && consumption.targets.some(t => (t.type === "itemUses") && !t.target);

/** Weapon attacks a creature could make. Some stat blocks have theirs in a feature, such as the 2024 wraith's Life Drain. */
const attacksOf = actor => actor.items.filter(i => ["weapon", "feat"].includes(i.type))
  .flatMap(i => i.system.activities?.getByType("attack") ?? [])
  .filter(a => ["mwak", "rwak"].includes(a.actionType) && !isUsedUp(a) && ((a.item.type === "weapon") || (a.activation.type === "action")));

function reachOf(activity) {
  const range = activity.range ?? {};
  const reach = Math.max(Number(range.reach) || 0, Number(range.value) || 0, Number(range.long) || 0);
  return Math.max(5, reach);
}

/** The fastest a fallen creature can move, by whatever way. That falling made it unconscious or prone doesn't hold it, a curse does. */
function bestSpeed(actor) {
  const { system, statuses, _source } = actor;
  const { movement = {} } = system.attributes ?? {};
  const held = ["grappled", "paralyzed", "petrified", "restrained"].some(s => statuses.has(s))
    || actor.appliedEffects.some(e => e.changes.some(c => /^system\.attributes\.movement\.(walk|all)$/.test(c.key) && /^\*?0$/.test(c.value)));
  const fell = !held && ["unconscious", "prone"].some(s => statuses.has(s));
  const speeds = fell ? [movement.fromSpecies, _source.system.attributes?.movement] : [movement];
  return Math.max(0, ...speeds.flatMap(s => Object.keys(CONFIG.DND5E.movementTypes).map(type => Number(s?.[type]) || 0)));
}

/** Choose what a fallen creature attacks with, and whom. Resolves to null if there is nothing to do or the player backs out. */
async function planPuppet(hunter, token, amplified) {
  const attacks = attacksOf(token.actor);
  const name = escape(nameOf(token));
  const cannot = why => {
    ui.notifications.warn(`${nameOf(token)} ${why}`);
    return null;
  };
  if ( !attacks.length ) return cannot("has no weapon attack to make.");
  const uuid = await choose("Fallen Puppet", `<p>What does ${name} attack with?</p>`, attacks.map(a => ({
    value: a.uuid, label: escape(a.item.name), hint: `${reachOf(a)} ft`
  })));
  if ( !uuid ) return null;
  const attack = attacks.find(a => a.uuid === uuid);
  const move = amplified ? Math.floor(bestSpeed(token.actor) / 2) : 0;
  const reach = reachOf(attack);
  const victims = sceneTokens().filter(t => (t !== token) && !t.document.hidden && (distanceBetween(token, t) <= (reach + move))
    && (t.actor.system.attributes?.hp?.value > 0))
    .sort((a, b) => isEnemy(tokenFor(hunter), b) - isEnemy(tokenFor(hunter), a) || distanceBetween(token, a) - distanceBetween(token, b));
  if ( !victims.length ) return cannot("has nobody in reach to attack.");
  const id = await choose("Fallen Puppet", `<p>Who does ${name} attack?</p>`, victims.map(t => ({
    value: t.id, label: escape(nameOf(t)), hint: `${Math.round(distanceBetween(token, t))} ft`
  })), { always: true });
  const victim = victims.find(t => t.id === id);
  return victim ? { attack: uuid, victim: victim.document.uuid, move, reach } : null;
}

remote("puppetAttack", async (hunterUuid, tokenUuid, { attack: activityUuid, victim: victimUuid, amplified, move, reach }) => {
  const hunter = fromUuidSync(hunterUuid);
  const activity = await fromUuid(activityUuid);
  const place = fromUuidSync(tokenUuid);
  if ( place && (place.parent !== canvas.scene) ) {
    // The attack can only be rolled on the scene it happens in
    if ( !(await confirm("Fallen Puppet", `<p>${escape(hunter.name)} makes ${escape(place.name)} attack
      ${escape(fromUuidSync(victimUuid)?.name)} in ${escape(place.parent.name)}. Go there to roll it?</p>`,
    { yes: "Go there", no: "Skip it" })) ) return;
    await place.parent.view();
  }
  const token = place?.object;
  const victim = fromUuidSync(victimUuid)?.object;
  if ( !activity || !token || !victim ) return;
  const name = escape(nameOf(token));
  await sayLine(hunter, "Blood Curse of the Fallen Puppet", `${name} rises for one last attack against ${escape(nameOf(victim))}${
    amplified ? `, after moving up to ${move} feet` : ""}.`);
  if ( amplified && (distanceBetween(token, victim) > reach) && !(await confirm("Fallen Puppet",
    `<p>Move ${name} up to ${move} feet so it can reach ${escape(nameOf(victim))}, then roll its attack.</p>`,
    { yes: "Attack", no: "Skip it" })) ) return;

  const bonus = amplified ? Math.max(1, hemocraft(hunter).mod) : 0;
  const [boost] = bonus ? await token.actor.createEmbeddedDocuments("ActiveEffect", [{
    name: "Fallen Puppet", img: "icons/magic/death/skull-humanoid-worn-teal.webp", origin: hunter.uuid,
    changes: ["mwak", "rwak"].map(t => ({ key: `system.bonuses.${t}.attack`, mode: MODES.ADD, value: `+${bonus}` })),
    flags: { [MODULE_ID]: { puppet: true } }
  }]) : [];
  try {
    await MidiQOL.completeActivityUse(await fromUuid(activityUuid), {
      midiOptions: {
        targetUuids: [victimUuid], ignoreUserTargets: true,
        workflowOptions: { targetConfirmation: "none", allowIncapacitated: true, bloodHunterPuppet: true }
      }
    }, { configure: false });
  } finally {
    if ( boost ) await deleteEffects([boost]);
  }
});

/* -------------------------------------------- */
/*  Bloated Agony                               */
/* -------------------------------------------- */

afterAttackRoll("Bloated Agony", async workflow => {
  const creature = workflow.actor;
  if ( !game.combat?.started || (game.combat.combatant?.actor !== creature) ) return;
  const turn = turnKey();
  for ( const effect of ownEffects(creature, k => k.startsWith("curse-bloated-agony")) ) {
    const before = bhFlag(effect, "attacks");
    const count = (before?.turn === turn ? before.count : 0) + 1;
    await updateEffect(effect, { [`flags.${MODULE_ID}.attacks`]: { turn, count } });
    const hunter = hunterOf(effect);
    const token = workflow.token ?? tokenFor(creature);
    if ( (count === 2) && hunter && token ) await dealDamage(hunter, token, "1d8", "necrotic", "Blood Curse of Bloated Agony");
  }
});

/* -------------------------------------------- */
/*  Marked and Anxious: advantage               */
/* -------------------------------------------- */

Hooks.on("midi-qol.preAttackRollConfig", workflow => {
  if ( !isBH(workflow?.actor) || !workflow.targets?.size ) return;
  const [target] = workflow.targets;
  if ( ownEffects(target?.actor, "curse-marked-amplified", workflow.actor).length ) {
    workflow.attackRollModifierTracker?.advantage.add("Blood Curse of the Marked");
  }
});

afterAttackRoll("The advantage of Marked", async workflow => {
  if ( !isBH(workflow.actor) ) return;
  for ( const token of workflow.targets ?? [] ) {
    const spent = ownEffects(token.actor, "curse-marked-amplified", workflow.actor);
    if ( spent.length ) await deleteEffects(spent);
  }
});

Hooks.on("dnd5e.preRollSkill", config => {
  if ( config.skill !== "itm" ) return;
  let against = targets();
  if ( !against.length && isBH(config.subject) ) {
    const mine = sceneTokens().filter(t => hasEffect(t.actor, "curse-anxious", config.subject));
    if ( mine.length === 1 ) against = mine;
  }
  if ( against.some(t => hasEffect(t.actor, "curse-anxious")) ) setRollMode(config, "advantage");
});

// Midi-QOL doesn't clear effects after concentration saves, so do it here
Hooks.on("dnd5e.rollConcentrationV2", guarded("Muddled Mind", async (rolls, { subject }) => {
  const spent = ownEffects(subject, "curse-muddled-mind");
  if ( spent.length ) await deleteEffects(spent);
}));

