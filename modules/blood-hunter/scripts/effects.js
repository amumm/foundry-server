/**
 * Putting blood hunter effects on creatures and ending them on time.
 *
 * Effects say when they end with flags.blood-hunter.expires (see EXPIRES in tools/blood-hunter/lib/helpers.mjs). In a
 * fight that becomes a countdown of turn starts or ends, kept by the active GM. Such an effect gets no Foundry duration,
 * so Times Up leaves it alone and the two never delete the same effect at once. Outside a fight it lasts for game time.
 */
import {
  MODES, MODULE_ID, bhFlag, bhLevel, createEffects, deleteEffects, escape, guarded, isBH, lastingUuid, ownEffects, pause
} from "./core.js";

/* -------------------------------------------- */
/*  Applying                                    */
/* -------------------------------------------- */

const resolve = (value, rollData) => String(value).replace(/@([a-z][\w.-]*\w)/gi, (match, path) => {
  const found = foundry.utils.getProperty(rollData, path);
  return (found === undefined) || (found === null) ? match : String(found);
});

/** Fill in who an effect came from, the numbers in it (unless it is marked "live") and when it ends. */
function stamp(data, hunter, target) {
  const own = data.flags[MODULE_ID];
  const rollData = hunter.getRollData();
  own.source = lastingUuid(hunter);
  // An immune creature doesn't fail saves for being stunned either
  if ( data.statuses?.includes("stunned") && target.system.traits?.ci?.value.has("stunned") ) data.changes = [];
  if ( !own.live ) data.changes = (data.changes ?? []).map(c => ({ ...c, value: resolve(c.value, rollData) }));
  if ( !own.expires ) return data;
  const rounds = ["minute", "save"].includes(own.expires) ? 10 : Number(resolve(own.rounds ?? 1, rollData)) || 1;
  const expiry = expiryFor(own.expires, hunter, target, rounds);
  if ( expiry ) {
    own.expiry = expiry;
    data.duration = { ...data.duration, seconds: null, rounds: null, turns: null };
    data.description = `${data.description ?? ""}<p><em>${endingOf(own.expires, hunter, target, rounds)}</em></p>`;
  }
  else {
    own.fades = Date.now();
    data.duration = { ...data.duration, seconds: rounds * CONFIG.time.roundTime, rounds: null, turns: null };
  }
  return data;
}

/** When an effect ends, in words. */
function endingOf(expires, hunter, target, rounds) {
  const [h, t] = [escape(hunter.name), escape(target.name)];
  return {
    sourceTurnEnd: `Until the end of ${h}'s turn.`,
    sourceNextTurnEnd: `Until the end of ${h}'s next turn.`,
    sourceNextTurnStart: `Until the start of ${h}'s next turn.`,
    targetTurnEnd: `Until the end of ${t}'s turn.`,
    targetNextTurnEnd: `Until the end of ${t}'s next turn.`,
    save: "Until it succeeds on the saving throw, or the fight ends."
  }[expires] ?? `Lasts ${rounds} ${rounds === 1 ? "round" : "rounds"}.`;
}

/**
 * Put one of an item's effects on a creature, replacing an earlier copy from the same blood hunter.
 * @param {Actor} hunter
 * @param {Item} item       Item that holds the effect.
 * @param {string} key      The effect's flags.blood-hunter.key.
 * @param {Actor} target
 * @param {object} [options]
 * @param {object[]} [options.changes]  Extra changes.
 * @param {object} [options.flags]      Extra blood hunter flags.
 * @param {string} [options.expires]    When it ends, if not the item's default.
 * @param {string} [options.name]
 */
export async function applyEffect(hunter, item, key, target, { changes = [], flags = {}, expires, name, ...data } = {}) {
  const source = item?.effects.find(e => bhFlag(e, "key") === key);
  if ( !source || !target ) return null;
  const effect = source.toObject();
  delete effect._id;
  Object.assign(effect, { transfer: false, origin: item.uuid, ...data });
  if ( name ) effect.name = name;
  effect.changes.push(...changes.map(([k, mode, value, priority = null]) => ({ key: k, mode, value: String(value), priority })));
  Object.assign(effect.flags[MODULE_ID], flags);
  if ( expires ) effect.flags[MODULE_ID].expires = expires;
  await deleteEffects(ownEffects(target, key, hunter).filter(e => !flags.stack));
  const [uuid] = await createEffects(target, [stamp(effect, hunter, target)]) ?? [];
  return uuid ?? null;
}

/** Whether a creature has one of this blood hunter's effects. */
export const hasEffect = (actor, key, hunter = null) => ownEffects(actor, key, hunter).length > 0;

/** The blood hunter an effect came from. */
export const hunterOf = effect => {
  const actor = fromUuidSync(bhFlag(effect, "source") ?? "");
  return actor instanceof Actor ? actor : null;
};

/** Midi-QOL and the chat card's effect list copy an item's effects as they are, so fill those in as they are made. */
Hooks.on("preCreateActiveEffect", effect => {
  if ( !(effect.parent instanceof Actor) || !bhFlag(effect, "key") || bhFlag(effect, "source") || effect.transfer ) return;
  let origin = fromUuidSync(effect.origin ?? "", { strict: false });
  while ( origin && !(origin instanceof Actor) ) origin = origin.actor ?? origin.parent;
  if ( !isBH(origin) ) return;
  const { flags, changes, duration, description } = stamp(effect.toObject(), origin, effect.parent);
  effect.updateSource({ flags: { [MODULE_ID]: flags[MODULE_ID] }, changes, duration, description });
});

/* -------------------------------------------- */
/*  When effects end                            */
/* -------------------------------------------- */

const isIn = (combat, actor) => combat.combatants.some(c => c.actor === actor);

function combatOf(...actors) {
  const combats = [game.combat, ...game.combats].filter(c => c?.started);
  return combats.find(c => actors.every(a => isIn(c, a))) ?? combats.find(c => actors.some(a => isIn(c, a))) ?? null;
}

/** Turn "until the end of your next turn" into a number of turn ends to wait for, or null outside a fight. */
function expiryFor(expires, hunter, target, rounds) {
  const combat = combatOf(hunter, target);
  if ( !combat ) return null;
  const current = combat.combatant?.actor;
  const [who, at, count] = {
    sourceTurnEnd: [hunter, "end", 1],
    sourceNextTurnEnd: [hunter, "end", current === hunter ? 2 : 1],
    sourceNextTurnStart: [hunter, "start", 1],
    targetTurnEnd: [target, "end", 1],
    targetNextTurnEnd: [target, "end", current === target ? 2 : 1],
    minute: [hunter, "start", 10],
    // Not counted down. It ends on a successful save, or with the fight
    save: [target, "save", 1],
    rounds: [hunter, "start", rounds]
  }[expires];
  const counted = isIn(combat, who) ? who : isIn(combat, hunter) ? hunter : target;
  return { who: lastingUuid(counted), at, count, combat: combat.id };
}

const turnStart = [];
/** Run at the start of each combatant's turn, on the active GM's client. */
export const onTurnStart = fn => turnStart.push(fn);

/** Every turn that ended and started since the last place in a combat, including ones the GM skipped over. */
function turnsSince(combat, last, current) {
  const started = combat.combatants.get(current.combatantId) ?? null;
  if ( !last?.round || !last.combatantId ) return [{ ended: null, started }];
  const { turns } = combat;
  // Looked up again, as creatures joining or leaving a fight move the others in the order
  let turn = turns.findIndex(c => c.id === last.combatantId);
  let ended = turns[turn] ?? null;
  if ( !ended ) turn = last.turn - 1;
  let { round } = last;
  const steps = [];
  while ( ((round < current.round) || ((round === current.round) && (turn < current.turn))) && (steps.length < 200) ) {
    turn++;
    if ( turn >= turns.length ) {
      turn = 0;
      round++;
    }
    const done = (round > current.round) || ((round === current.round) && (turn >= current.turn));
    const next = done ? started : turns[turn];
    steps.push({ ended, started: next });
    ended = next;
  }
  return steps;
}

/** Creatures that may carry an effect: those in a fight and in its scenes, on the current scene, and every world actor. */
function* everyone(combat = null, { world = !combat } = {}) {
  const seen = new Set();
  const fighters = combat?.combatants.contents ?? [];
  const scenes = new Set([canvas?.scene, ...fighters.map(c => game.scenes.get(c.sceneId))]);
  const actors = [
    ...fighters.map(c => c.actor),
    ...[...scenes].flatMap(s => s?.tokens.map(t => t.actor) ?? []),
    ...(world ? game.actors : [])
  ];
  for ( const actor of actors ) {
    if ( !actor || seen.has(actor.uuid) ) continue;
    seen.add(actor.uuid);
    yield actor;
  }
}

async function countDown(combat, test) {
  const over = [];
  for ( const actor of everyone(combat) ) {
    for ( const effect of actor.effects ) {
      const expiry = bhFlag(effect, "expiry");
      if ( !expiry || (expiry.at === "save") || !test(expiry) ) continue;
      if ( expiry.count <= 1 ) over.push(effect);
      else await effect.update({ [`flags.${MODULE_ID}.expiry.count`]: expiry.count - 1 });
    }
  }
  await deleteEffects(over);
}

async function changeTurns(combat, steps) {
  for ( const { ended, started } of steps ) {
    if ( ended?.actor ) await countDown(combat, e => (e.at === "end") && (e.who === lastingUuid(ended.actor)));
    // Someone who left the fight has no turns, so what waits for one goes by rounds
    if ( ended && started && (started === combat.turns[0]) ) {
      const present = new Set(combat.combatants.map(c => lastingUuid(c.actor)));
      await countDown(combat, e => (e.combat === combat.id) && !present.has(e.who));
    }
    if ( !started?.actor ) continue;
    await countDown(combat, e => (e.at === "start") && (e.who === lastingUuid(started.actor)));
    for ( const fn of turnStart ) await fn(started.actor, combat);
  }
}

/**
 * How far each fight has got. Foundry's own "previous" state is one object that it keeps changing, so when turns go by fast
 * the hook reports the wrong one. Going back a turn leaves this alone, so that turn isn't counted twice.
 */
const places = new Map();
let turnQueue = Promise.resolve();

Hooks.on("combatTurnChange", (combat, prior, current) => {
  if ( !prior?.round ) places.delete(combat.id);
  const last = places.get(combat.id) ?? prior;
  const steps = turnsSince(combat, last, current);
  if ( steps.length || (last.combatantId === current.combatantId) ) places.set(combat.id, { ...current });
  if ( !game.user.isActiveGM || !steps.length ) return;
  // One at a time: two at once would read the same count, and an effect would last too long
  turnQueue = turnQueue.then(guarded("Turn change", () => changeTurns(combat, steps)));
});

const endAll = async (test, combat = null) => {
  const over = [];
  for ( const actor of everyone(combat, { world: true }) ) over.push(...actor.effects.filter(test));
  await deleteEffects(over);
};

Hooks.on("deleteCombat", guarded("Combat end", async combat => {
  places.delete(combat.id);
  if ( !game.user.isActiveGM ) return;
  // Tokens are often cleared away along with the fight, so let those go first
  await pause(150);
  await endAll(e => bhFlag(e, "expiry")?.combat === combat.id, combat);
}));

/**
 * Outside a fight the clock often stands still, so an effect meant to last seconds is also dropped after ten real minutes.
 * Otherwise a curse from the last conversation would still be there when the next fight starts.
 */
const FADES_AFTER = 10 * 60 * 1000;

function fadeLater(effect) {
  const since = bhFlag(effect, "fades");
  if ( !since || !(effect.parent instanceof Actor) ) return;
  const { uuid } = effect;
  setTimeout(guarded("Fading", async () => {
    const current = await fromUuid(uuid);
    if ( game.user.isActiveGM && current && !combatOf(current.parent) ) await deleteEffects([current]);
  }), Math.max(1000, (since + FADES_AFTER) - Date.now()));
}

Hooks.on("createActiveEffect", effect => {
  if ( game.user.isGM ) fadeLater(effect);
});
Hooks.once("ready", () => {
  if ( game.user.isGM ) for ( const actor of everyone() ) actor.effects.forEach(fadeLater);
});

Hooks.on("updateWorldTime", guarded("Time passing", async () => {
  if ( !game.user.isActiveGM || game.modules.get("times-up")?.active ) return;
  await endAll(e => bhFlag(e, "key") && (e.duration?.type === "seconds") && (e.duration.remaining <= 0));
}));

/** End what doesn't outlast a rest. A hybrid form has no time limit from 18th level, so it takes a night's sleep to end that. */
export const endAtRest = (actor, { longRest }) => deleteEffects(actor.effects.filter(e => {
  if ( (bhFlag(e, "key") === "hybrid") && !longRest && (bhLevel(actor) >= 18) ) return false;
  return bhFlag(e, "endsOnRest") || bhFlag(e, "expiry") || bhFlag(e, "fades");
}));

// A blood hunter's own rites come first, so rites.js calls it for them
Hooks.on("dnd5e.restCompleted", guarded("Ending effects on a rest", async (actor, result) => {
  if ( actor.isOwner && !isBH(actor) ) await endAtRest(actor, result);
}));

export { MODES };
