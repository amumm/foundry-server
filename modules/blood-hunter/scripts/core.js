/**
 * Shared helpers: finding features and tokens, talking to players, and doing things to documents this user doesn't own.
 */
export const MODULE_ID = "blood-hunter";
export const BH_CLASS = "blood-hunter";

const { ACTIVE_EFFECT_MODES } = CONST;
export const MODES = ACTIVE_EFFECT_MODES;

export const report = (what, err) => console.error(`${MODULE_ID} | ${what}`, err);

/** Run a hook handler without letting its errors stop anyone else's. */
export const guarded = (what, fn) => async (...args) => {
  try {
    return await fn(...args);
  } catch(err) {
    report(`${what} failed`, err);
  }
};

/* -------------------------------------------- */
/*  Reading actors and items                    */
/* -------------------------------------------- */

export const isBH = actor => !!actor?.classes?.[BH_CLASS];
export const bhLevel = actor => actor?.classes?.[BH_CLASS]?.system?.levels ?? 0;
export const feature = (actor, identifier) => actor?.items?.find(i => i.system?.identifier === identifier) ?? null;
export const hasFeature = (actor, identifier) => !!feature(actor, identifier);
export const bhFlag = (doc, key) => doc?.flags?.[MODULE_ID]?.[key];

export const ownActivity = (item, name) => item?.system?.activities?.find(a => a.name === name) ?? null;

export const riteOn = item => item?.effects?.find(e => bhFlag(e, "rite") && !e.disabled) ?? null;
export const riteWeapons = actor => actor?.items?.filter(i => (i.type === "weapon") && riteOn(i)) ?? [];
export const hasActiveRite = actor => riteWeapons(actor).length > 0;

export function hemocraft(actor) {
  return actor.getRollData().hemocraft ?? { ability: "int", mod: 0, dc: 8, die: "1d4", faces: 4 };
}

/** Effects this module put on an actor, by key, optionally only those from one blood hunter. */
export function ownEffects(actor, key, source = null) {
  const matches = typeof key === "function" ? key : k => k === key;
  return actor?.effects?.filter(e => matches(bhFlag(e, "key") ?? "", e) && !e.disabled
    && (!source || (bhFlag(e, "source") === source.uuid))) ?? [];
}

export function wearingHeavyArmor(actor) {
  return actor?.items?.some(i => (i.type === "equipment") && i.system?.equipped
    && (i.system?.type?.value === "heavy")) ?? false;
}

/** Statuses a creature can't act or react with. */
const HELPLESS = ["incapacitated", "stunned", "paralyzed", "petrified", "unconscious", "dead", "sleeping"];
export const isHelpless = actor => ((actor?.system?.attributes?.hp?.value ?? 1) <= 0)
  || HELPLESS.some(s => actor?.statuses?.has(s));

/** Creature types without blood. Curses only touch them when amplified. */
const BLOODLESS = ["construct", "elemental", "ooze", "plant", "undead"];
export const creatureType = actor => actor?.system?.details?.type?.value ?? (actor?.type === "character" ? "humanoid" : "");
export const isBloodless = actor => BLOODLESS.includes(creatureType(actor));

export function setting(key, fallback) {
  try {
    return game.settings.get(MODULE_ID, key);
  } catch(err) {
    return fallback;
  }
}

/* -------------------------------------------- */
/*  Midi-QOL                                    */
/* -------------------------------------------- */

export const midiConfig = () => globalThis.MidiQOL?.configSettings?.() ?? {};

/** The creatures an attack struck. When Midi-QOL isn't checking hits, rolling damage means the attack hit. */
export function struck(workflow) {
  if ( workflow?.hitTargets?.size ) return [...workflow.hitTargets];
  if ( (midiConfig().autoCheckHit === "none") && workflow?.activity?.attack ) return [...(workflow.targets ?? [])];
  return [];
}

/** Total of the damage rolled, including bonus damage. */
export const damageRolled = workflow => (workflow?.damageTotal ?? 0) + (workflow?.bonusDamageTotal ?? 0);

/** The options this module passed along when it used an activity itself. */
export const autoUse = source => source?.workflowOptions?.bloodHunter
  ?? source?.midiOptions?.workflowOptions?.bloodHunter ?? null;

/** Use an activity to the end, on this client. Resolves to its workflow, or undefined if it was cancelled. */
export async function useActivity(activity, { targets = [], auto = {}, options = {} } = {}) {
  const workflow = await MidiQOL.completeActivityUse(activity, {
    midiOptions: {
      targetUuids: targets.map(t => (t.document ?? t).uuid),
      ignoreUserTargets: true,
      workflowOptions: { targetConfirmation: "none", bloodHunter: auto, ...options }
    }
  }, { configure: false });
  return workflow?.aborted ? undefined : workflow;
}

/** Pick one of the weapons in hand and attack with it, for features that give an extra attack. */
export async function attackWith(actor, title, { mode = null } = {}) {
  const weapons = actor.items.filter(i => (i.type === "weapon") && i.system.equipped && i.system.activities?.getByType("attack").length
    && ((i.system.identifier !== "ly-predatory-strikes") || bhFlag(actor, "lycanHybrid"))
    && (!mode || i.system.attackModes?.some(m => m.value === mode)));
  if ( !weapons.length ) return ui.notifications.warn(`You have no ${mode === "offhand" ? "light melee " : ""}weapon equipped.`);
  if ( !targets().length ) ui.notifications.info("Target who you attack, then pick a weapon.");
  const id = await choose(title, "<p>Which weapon do you attack with?</p>", weapons.map(w => ({ value: w.id, label: escape(w.name) })), {
    always: !targets().length
  });
  const [attack] = weapons.find(w => w.id === id)?.system.activities.getByType("attack") ?? [];
  if ( attack ) await attack.use(mode ? { midiOptions: { workflowOptions: { bloodHunterMode: mode } } } : {}, { configure: false });
}

// The activity here is a copy made for this one use, so the weapon's own attack mode doesn't change
Hooks.on("midi-qol.preAttackRoll", workflow => {
  const mode = workflow.workflowOptions?.bloodHunterMode;
  if ( mode ) workflow.activity.attackMode = mode;
});

/** Give a d20 test advantage. Set on the roll itself, because Midi-QOL replaces what the process is told. */
export function giveAdvantage(config) {
  config.advantage = true;
  config.rolls ??= [{}];
  if ( !config.rolls.length ) config.rolls.push({});
  for ( const roll of config.rolls ) roll.options = { ...(roll.options ?? {}), advantage: true };
}

/* -------------------------------------------- */
/*  Steps of using something                    */
/* -------------------------------------------- */

const before = [];
const after = [];

/** Run before an activity is used, before anything is spent. Return false to call it off. */
export const beforeUse = fn => before.push(fn);

/** Run once an activity has played out. These run one after the other so their questions don't overlap. */
export const afterUse = fn => after.push(fn);

Hooks.on("midi-qol.preTargeting", async ({ activity, token, config }) => {
  for ( const fn of before ) {
    try {
      if ( (await fn(activity, { token, workflow: config.workflow, config })) === false ) return false;
    } catch(err) {
      report("A check before use failed", err);
    }
  }
});

Hooks.on("midi-qol.RollComplete", async workflow => {
  for ( const fn of after ) {
    try {
      await fn(workflow);
    } catch(err) {
      report("A step after use failed", err);
    }
  }
});

/** Leave a note for the steps that follow in the same use. */
export const note = (workflow, data) => {
  workflow.workflowOptions ??= {};
  workflow.workflowOptions.bloodHunter = { ...(workflow.workflowOptions.bloodHunter ?? {}), ...data };
};

/* -------------------------------------------- */
/*  Tokens                                      */
/* -------------------------------------------- */

export const tokenFor = actor => actor?.token?.object ?? actor?.getActiveTokens?.()?.[0] ?? null;
export const targets = () => [...(game.user.targets ?? [])];
export const sceneTokens = () => canvas?.tokens?.placeables?.filter(t => t.actor) ?? [];
export const nameOf = token => globalThis.MidiQOL?.getTokenPlayerName?.(token) || token?.name || "the creature";

export function distanceBetween(a, b) {
  if ( !a || !b ) return Infinity;
  if ( globalThis.MidiQOL?.computeDistance ) {
    const distance = MidiQOL.computeDistance(a, b);
    if ( distance >= 0 ) return distance;
  }
  return canvas.grid.measurePath([a.center, b.center]).distance;
}

/** Whether one token can see another. Assumes yes when it can't be worked out. */
export function sees(a, b) {
  try {
    return globalThis.MidiQOL?.canSee ? MidiQOL.canSee(a, b) !== false : true;
  } catch(err) {
    return true;
  }
}

export const isEnemy = (a, b) => ((a?.document?.disposition ?? 0) * (b?.document?.disposition ?? 0)) < 0
  || ((a?.document?.disposition ?? 0) !== (b?.document?.disposition ?? 0));

/** Point this user's targets at the given tokens. */
export function setTargets(tokens) {
  canvas.tokens?.setTargets?.(tokens.map(t => t.id), { mode: "replace" });
}

/* -------------------------------------------- */
/*  Chat                                        */
/* -------------------------------------------- */

export const say = (actor, content, data = {}) => ChatMessage.create({
  speaker: ChatMessage.getSpeaker({ actor }), content, ...data
});

export const sayLine = (actor, title, text, data = {}) => say(actor, `<p><strong>${title}:</strong> ${text}</p>`, data);

export const list = lines => `<ul>${lines.map(l => `<li>${l}</li>`).join("")}</ul>`;
export const escape = text => foundry.utils.escapeHTML?.(String(text ?? "")) ?? String(text ?? "");

export async function heal(actor, amount, title) {
  if ( amount <= 0 ) return;
  await actor.applyDamage(-amount);
  await sayLine(actor, title, `${escape(actor.name)} regains ${amount} hit points.`);
}

/* -------------------------------------------- */
/*  Asking                                      */
/* -------------------------------------------- */

/**
 * Show a question on this client. Resolves to the chosen action, or null if it was closed or timed out.
 * @param {object} question
 * @param {string} question.title
 * @param {string} question.content
 * @param {{action: string, label: string, icon?: string, default?: boolean}[]} question.buttons
 * @param {number} [question.timeout]  Seconds to wait before taking no answer as "no".
 */
export async function ask({ title, content = "", buttons, timeout = 0 }) {
  const { DialogV2 } = foundry.applications.api;
  const id = `blood-hunter-ask-${foundry.utils.randomID()}`;
  let timer;
  if ( timeout ) timer = setTimeout(() => foundry.applications.instances.get(id)?.close(), timeout * 1000);
  try {
    return await DialogV2.wait({
      id,
      classes: ["blood-hunter-ask"],
      window: { title, icon: "fa-solid fa-droplet" },
      position: { width: 420 },
      content,
      buttons: buttons.map((b, i) => ({ icon: "", default: b.default ?? (i === 0), ...b })),
      rejectClose: false
    }) ?? null;
  } finally {
    clearTimeout(timer);
  }
}

export const confirm = async (title, content, { yes = "Yes", no = "No", timeout = 0 } = {}) => (await ask({
  title, content, timeout, buttons: [{ action: "yes", label: yes }, { action: "no", label: no }]
})) === "yes";

/**
 * Pick one thing from a list. One option needs no question.
 * @param {{value: string, label: string, hint?: string}[]} options
 */
export async function choose(title, content, options, { always = false, timeout = 0 } = {}) {
  if ( !options.length ) return null;
  if ( (options.length === 1) && !always ) return options[0].value;
  if ( options.length <= 6 ) {
    const answer = await ask({
      title, content, timeout,
      buttons: options.map((o, i) => ({ action: `pick${i}`, label: o.hint ? `${o.label} (${o.hint})` : o.label }))
    });
    return answer?.startsWith("pick") ? options[Number(answer.slice(4))].value : null;
  }
  const picked = await pickMany(title, content, [{ name: "choice", options }]);
  return picked?.choice ?? null;
}

/** One dropdown per field. Resolves to {name: value}, or null. */
export async function pickMany(title, content, fields, { ok = "OK" } = {}) {
  const row = ({ name, label = "", options, value = "" }) => `
    <div class="form-group">${label ? `<label>${label}</label>` : ""}
      <div class="form-fields"><select name="${name}">${options.map(o => `
        <option value="${escape(o.value)}" ${o.value === value ? "selected" : ""}>${escape(o.label)}${o.hint ? ` (${escape(o.hint)})` : ""}</option>`).join("")}
      </select></div>
    </div>`;
  return foundry.applications.api.DialogV2.input({
    window: { title, icon: "fa-solid fa-droplet" },
    classes: ["blood-hunter-ask"],
    position: { width: 440 },
    content: `${content}${fields.map(row).join("")}`,
    ok: { label: ok },
    rejectClose: false
  });
}

/** The user who should answer for a character: whoever plays it, otherwise the GM. */
export function playerOf(actor) {
  const owners = game.users.filter(u => u.active && !u.isGM && actor.testUserPermission(u, "OWNER"));
  return owners.find(u => u.character?.id === actor.id) ?? owners[0] ?? game.users.activeGM;
}

/** How long to wait for a reaction. Follows Midi-QOL's own reaction timer. */
export const reactionTimeout = () => Math.max(15, Number(midiConfig().reactionTimeout) || 30);

/* -------------------------------------------- */
/*  Sockets                                     */
/* -------------------------------------------- */

let socket = null;
const handlers = {};

/** Make a function callable on another client. Call before "socketlib.ready". */
export function remote(name, fn) {
  handlers[name] = fn;
}

Hooks.once("socketlib.ready", () => {
  socket = socketlib.registerModule(MODULE_ID);
  for ( const [name, fn] of Object.entries(handlers) ) socket?.register(name, fn);
});

export async function asGM(name, ...args) {
  if ( game.user.isGM ) return handlers[name](...args);
  if ( !game.users.activeGM ) {
    ui.notifications.warn("Blood Hunter: a GM needs to be connected for this.");
    return null;
  }
  return socket.executeAsGM(name, ...args);
}

/** Run something for the person playing a character, giving up after the reaction timer. */
export async function asPlayerOf(actor, name, ...args) {
  const user = playerOf(actor);
  if ( !user ) return null;
  if ( user.id === game.user.id ) return handlers[name](...args);
  const limit = new Promise(resolve => setTimeout(() => resolve(null), (reactionTimeout() * 4) * 1000));
  return Promise.race([
    socket.executeAsUser(name, user.id, ...args).catch(err => {
      report(`Could not reach ${user.name}`, err);
      return null;
    }),
    limit
  ]);
}

/* -------------------------------------------- */
/*  Changing documents                          */
/* -------------------------------------------- */

const isOurs = data => !!data?.flags?.[MODULE_ID];

remote("createEffects", async (actorUuid, effects) => {
  const actor = await fromUuid(actorUuid);
  const created = await actor?.createEmbeddedDocuments("ActiveEffect", effects.filter(isOurs));
  return created?.map(e => e.uuid) ?? [];
});

remote("deleteEffects", async uuids => {
  for ( const uuid of uuids ) await removeQuietly(await fromUuid(uuid));
});

remote("updateEffect", async (uuid, changes) => {
  const effect = await fromUuid(uuid);
  if ( isOurs(effect) ) await effect.update(changes);
});

const exists = effect => !!effect?.parent?.effects?.has(effect.id);
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

/** Delete an effect unless something else already has, or is doing it at the same moment. */
async function removeQuietly(effect) {
  if ( !exists(effect) ) return;
  try {
    await effect.delete();
  } catch(err) {
    await pause(250);
    if ( exists(effect) ) throw err;
  }
}

/** The plain condition effects the system and DAE keep in step with an actor's other effects and immunities. */
const isCondition = effect => /^dnd5e[a-z]+0*$/i.test(effect.id);

/** Names for a chat line. A condition isn't named next to the effect that causes it. */
export function named(effects) {
  const causes = effects.filter(e => !isCondition(e));
  return (causes.length ? causes : effects).map(e => escape(e.name));
}

/** End conditions along with what causes them. DAE takes away conditions left without a cause, so give it time to. */
export async function cureEffects(effects) {
  const conditions = effects.filter(isCondition);
  await deleteEffects(effects.filter(e => !isCondition(e)));
  if ( !conditions.length ) return;
  if ( conditions.length < effects.length ) await pause(300);
  await deleteEffects(conditions.filter(exists));
}

export async function createEffects(actor, effects) {
  if ( !effects.length ) return [];
  if ( actor.isOwner ) return (await actor.createEmbeddedDocuments("ActiveEffect", effects)).map(e => e.uuid);
  return asGM("createEffects", actor.uuid, effects);
}

export async function deleteEffects(effects) {
  const mine = effects.filter(e => e.isOwner);
  const others = effects.filter(e => !e.isOwner);
  for ( const effect of mine ) await removeQuietly(effect);
  if ( others.length ) await asGM("deleteEffects", others.map(e => e.uuid));
}

export async function updateEffect(effect, changes) {
  if ( effect.isOwner ) return effect.update(changes);
  return asGM("updateEffect", effect.uuid, changes);
}

/** Deal damage through Midi-QOL, so it is applied or shown the way the table has Midi-QOL set up. */
export async function dealDamage(source, targetToken, formula, type, title) {
  const roll = await new CONFIG.Dice.DamageRoll(String(formula), source.getRollData(), { type }).evaluate();
  return new MidiQOL.DamageOnlyWorkflow(source, tokenFor(source), roll.total, type, [targetToken], roll, {
    flavor: title, itemCardUuid: "new"
  });
}
