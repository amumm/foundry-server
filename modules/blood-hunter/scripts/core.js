/**
 * Shared helpers: finding features and tokens, talking to players, and doing things to documents this user doesn't own.
 */
import { drawCard, el, picture } from "./receipt.js";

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

/** An actor's uuid. While it is polymorphed this is still the original's. */
export function lastingUuid(actor) {
  const { isPolymorphed, originalActor } = actor?.flags?.dnd5e ?? {};
  return (isPolymorphed && originalActor && !actor.isToken) ? `Actor.${originalActor}` : actor?.uuid;
}

/** Effects this module put on an actor, by key, optionally only those from one blood hunter. */
export function ownEffects(actor, key, source = null) {
  const matches = typeof key === "function" ? key : k => k === key;
  return actor?.effects?.filter(e => matches(bhFlag(e, "key") ?? "", e) && !e.disabled
    && (!source || (bhFlag(e, "source") === lastingUuid(source)))) ?? [];
}

/** The turn being played, or null outside a fight. For things that work once per turn. */
export const turnKey = () => (game.combat?.started ? `${game.combat.id}.${game.combat.round}.${game.combat.turn}` : null);

export function wearingHeavyArmor(actor) {
  return actor?.items?.some(i => (i.type === "equipment") && i.system?.equipped
    && (i.system?.type?.value === "heavy")) ?? false;
}

/** Conscious with less than half of its hit points. */
export function belowHalf(actor) {
  const { value, max, effectiveMax = max } = actor.system.attributes.hp;
  return (value >= 1) && (value < (effectiveMax / 2));
}

/** Unconscious, dying or dead. */
export const isDown = actor => ((actor?.system?.attributes?.hp?.value ?? 1) <= 0)
  || ["unconscious", "dead"].some(s => actor?.statuses?.has(s));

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

/** Whether Midi-QOL works out who made their save. */
export const checksSaves = () => midiConfig().autoCheckSaves !== "none";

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

/**
 * Pick one of the weapons in hand and attack with it, for features that give an extra attack.
 * @param {string} [options.mode]   The attack mode to use.
 * @param {Token[]} [options.at]    Who to attack, unless the player has targeted someone by then.
 */
export async function attackWith(actor, title, { mode = null, at = [] } = {}) {
  const weapons = actor.items.filter(i => (i.type === "weapon") && i.system.equipped && i.system.activities?.getByType("attack").length
    && ((i.system.identifier !== "ly-predatory-strikes") || bhFlag(actor, "lycanHybrid"))
    && (!mode || i.system.attackModes?.some(m => m.value === mode)));
  if ( !weapons.length ) return ui.notifications.warn(`You have no ${mode === "offhand" ? "light melee " : ""}weapon equipped.`);
  const aimed = () => targets().length || at.length;
  if ( !aimed() ) ui.notifications.info("Target who you attack, then pick a weapon.");
  const id = await choose(title, "<p>Which weapon do you attack with?</p>", weapons.map(w => ({ value: w.id, label: w.name, img: w.img })), {
    always: !aimed()
  });
  const [attack] = weapons.find(w => w.id === id)?.system.activities.getByType("attack") ?? [];
  if ( !attack ) return;
  const usage = mode ? { midiOptions: { workflowOptions: { bloodHunterMode: mode } } } : {};
  if ( !targets().length && at.length ) aim(usage, at);
  await attack.use(usage, { configure: false });
}

// The activity here is a copy made for this one use, so the weapon's own attack mode doesn't change
Hooks.on("midi-qol.preAttackRoll", workflow => {
  const mode = workflow.workflowOptions?.bloodHunterMode;
  if ( mode ) workflow.activity.attackMode = mode;
});

/** Give a d20 test advantage or disadvantage. Set on the roll itself, because Midi-QOL replaces what the process is told. */
export function setRollMode(config, mode) {
  (config.bloodHunterModes ??= {})[mode] = true;
  config[mode] = true;
  config.rolls ??= [{}];
  if ( !config.rolls.length ) config.rolls.push({});
  for ( const roll of config.rolls ) roll.options = { ...(roll.options ?? {}), [mode]: true };
}

Hooks.on("dnd5e.preRollD20Test", (config, dialog) => {
  // For a roll this module makes. Told "advantage" from the start, Midi-QOL wouldn't look for disadvantage on the creature.
  if ( config.bloodHunterMode ) setRollMode(config, config.bloodHunterMode);
  if ( !config.bloodHunterModes ) return;
  // Midi-QOL may have picked the button that the roll window proposes before the mode was set
  const [up, down] = ["advantage", "disadvantage"].map(mode => !!config[mode] || config.rolls.some(r => r.options?.[mode]));
  dialog.options ??= {};
  dialog.options.defaultButton = up === down ? "normal" : up ? "advantage" : "disadvantage";
});

// If a creature's own effects give just one of the two on a skill, Midi-QOL lets only that count. With the other from here they cancel.
Hooks.on("dnd5e.postBuildD20TestRollConfig", ({ bloodHunterModes: modes }, { options }) => {
  const { ADVANTAGE, DISADVANTAGE, NORMAL } = CONFIG.Dice.D20Roll.ADV_MODE;
  const now = options?.advantageMode;
  if ( (modes?.advantage && (now === DISADVANTAGE)) || (modes?.disadvantage && (now === ADVANTAGE)) ) options.advantageMode = NORMAL;
});

/* -------------------------------------------- */
/*  Steps of using something                    */
/* -------------------------------------------- */

const before = [];
const after = [];
const afterAll = [];

/** Run before an activity is used, before anything is spent. Return false to call it off. */
export const beforeUse = fn => before.push(fn);

/**
 * Run once an activity has played out. These run one after the other so their questions don't overlap.
 * With "last" it runs after the others, and nothing waits for it.
 */
export const afterUse = (fn, { last = false } = {}) => (last ? afterAll : after).push(fn);

Hooks.on("midi-qol.preTargeting", async ({ activity, token, config, dialog }) => {
  for ( const fn of before ) {
    try {
      if ( (await fn(activity, { token, workflow: config.workflow, config, dialog })) === false ) {
        borrowed.delete(config.workflow);
        return false;
      }
    } catch(err) {
      report("A check before use failed", err);
    }
  }
});

Hooks.on("midi-qol.preAbort", workflow => returnTargets(workflow));

/**
 * Run once for each attack roll that was made: fn(workflow). A miss that nobody rolls damage for never gets to the steps after use,
 * at a table where hits or damage are done by hand.
 */
export function afterAttackRoll(name, fn) {
  const seen = new WeakSet();
  Hooks.on("midi-qol.AttackRollComplete", guarded(name, async workflow => {
    if ( !workflow.attackRoll || seen.has(workflow) ) return;
    seen.add(workflow);
    await fn(workflow);
  }));
}

/** Run once damage is rolled and it is known who takes it: fn(workflow). With saves rolled by hand, that is before anyone saves. */
export function beforeDamage(name, fn) {
  const seen = new WeakSet();
  Hooks.on("midi-qol.DamageRollComplete", guarded(name, async workflow => {
    if ( !workflow.hasSave || checksSaves() ) return;
    seen.add(workflow);
    await fn(workflow);
  }));
  Hooks.on("midi-qol.preAllRollsComplete", guarded(name, async workflow => {
    if ( !seen.has(workflow) ) await fn(workflow);
  }));
}

/** A use that is refused or called off before it plays out resolves to nothing, without a word from Midi-QOL. */
export function wrapUse() {
  for ( const type of ["damage", "heal", "save", "utility"] ) {
    libWrapper.register(MODULE_ID, `CONFIG.DND5E.activityTypes.${type}.documentClass.prototype.use`, async function(wrapped, usage = {}, ...args) {
      let results;
      try {
        results = await wrapped(usage, ...args);
        return results;
      } finally {
        if ( !results ) returnTargets(usage.workflow);
      }
    }, "WRAPPER");
  }
}

Hooks.on("midi-qol.RollComplete", async workflow => {
  returnTargets(workflow);
  for ( const fn of after ) {
    try {
      await fn(workflow);
    } catch(err) {
      report("A step after use failed", err);
    }
  }
  for ( const fn of afterAll ) Promise.resolve(fn(workflow)).catch(err => report("A step after use failed", err));
});

/** Leave a note for the steps that follow in the same use. */
export const note = (workflow, data) => {
  workflow.workflowOptions ??= {};
  workflow.workflowOptions.bloodHunter = { ...(workflow.workflowOptions.bloodHunter ?? {}), ...data };
};

/* -------------------------------------------- */
/*  Tokens                                      */
/* -------------------------------------------- */

export const targets = () => [...(game.user.targets ?? [])];
export const sceneTokens = () => canvas?.tokens?.placeables?.filter(t => t.actor) ?? [];

/** An actor's token on the current scene, also while the actor is polymorphed. */
export const tokenFor = actor => actor?.token?.object ?? actor?.getActiveTokens?.()?.[0]
  ?? (actor ? sceneTokens().find(t => lastingUuid(t.actor) === actor.uuid) : null) ?? null;

/** An actor's token documents in every scene. */
export const tokensOf = actor => (actor.isToken ? [actor.token]
  : actor.getDependentTokens({ linked: actor.type !== "character" }).filter(t => t.id));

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
  if ( isDown(a?.actor) ) return false;
  try {
    return globalThis.MidiQOL?.canSee ? MidiQOL.canSee(a, b) !== false : true;
  } catch(err) {
    return true;
  }
}

export const isEnemy = (a, b) => ((a?.document?.disposition ?? 0) * (b?.document?.disposition ?? 0)) < 0
  || ((a?.document?.disposition ?? 0) !== (b?.document?.disposition ?? 0));

/** Whether two creatures are on opposite sides, which a neutral one is with nobody. */
const isHostile = (a, b) => ((a?.document?.disposition ?? 0) * (b?.document?.disposition ?? 0)) < 0;

/** What the user had targeted before a use was aimed elsewhere, by workflow. */
const borrowed = new Map();

/** Use these tokens as the targets of the use that is starting. The user's own targets come back once it is over. */
export function aim(config, tokens) {
  config.midiOptions ??= {};
  config.midiOptions.targetsToUse = new Set(tokens);
  if ( config.workflow ) borrowed.set(config.workflow, { before: targets(), used: tokens });
}

/** Midi-QOL points the user's targets at whoever a use is aimed at and leaves them there, where the next attack would go. */
function returnTargets(workflow) {
  const lent = borrowed.get(workflow);
  if ( !lent ) return;
  borrowed.delete(workflow);
  const now = targets();
  // The player has targeted someone else by now, or let go of whoever it was
  if ( !now.every(t => lent.used.includes(t)) || (!now.length && lent.used.some(t => canvas.tokens.get(t.id))) ) return;
  canvas.tokens.setTargets(lent.before.filter(t => canvas.tokens.get(t.id)).map(t => t.id), { mode: "replace" });
}

/**
 * The one creature something is used on: the current target, or a pick from the creatures in range. Targets can be left over
 * from an attack or a spell, so several, or one that doesn't suit the use, only move to the front of the list.
 * @param {Token} token               Who is using it.
 * @param {object} config             The usage that is starting.
 * @param {object} options
 * @param {string} options.title
 * @param {string} options.question
 * @param {number} [options.range]
 * @param {boolean} [options.friendly]  Whether it helps: list friends first, and the user too.
 * @param {(actor: Actor) => string} [options.need]  Why a creature is a likely target, for a note in the list. Those come first.
 */
export async function pickTarget(token, config, { title, question, range = Infinity, friendly = false, need = null }) {
  const aimed = [...(config.midiOptions?.targetsToUse?.size ? config.midiOptions.targetsToUse : targets())];
  const why = t => need?.(t.actor) ?? "";
  const around = sceneTokens()
    .filter(t => (friendly || (t !== token)) && !t.document.hidden && (distanceBetween(token, t) <= range) && sees(token, t));
  if ( aimed.length === 1 ) {
    const [only] = aimed;
    if ( (friendly ? !isHostile(token, only) : isEnemy(token, only)) && (!need || why(only) || !around.some(why)) ) return only;
  }
  const order = [t => !why(t), t => isEnemy(token, t) === friendly, t => !aimed.includes(t), t => distanceBetween(token, t)];
  const nearby = [...new Set([...around, ...aimed])].sort((a, b) => {
    for ( const by of order ) if ( by(a) !== by(b) ) return by(a) - by(b);
    return 0;
  });
  if ( !nearby.length ) {
    ui.notifications.warn(`Target the creature first.${Number.isFinite(range) ? ` There is nobody you can see within ${range} feet.` : ""}`);
    return null;
  }
  const id = await choose(title, `<p>${question}</p>`, nearby.map(t => ({
    value: t.id, label: nameOf(t), img: t.document.texture.src,
    hint: [why(t), t === token ? "you" : token ? `${Math.round(distanceBetween(token, t))} ft` : ""].filter(Boolean).join(", ")
  })), { always: true });
  return nearby.find(t => t.id === id) ?? null;
}

/* -------------------------------------------- */
/*  Chat                                        */
/* -------------------------------------------- */

export const say = (actor, content, data = {}) => ChatMessage.create({
  speaker: ChatMessage.getSpeaker({ actor }), content, ...data
});

/** The picture of an actor's feature, by name. */
export const imageOf = (actor, name) => actor?.items?.find(i => i.name === name)?.img ?? "";

/** Say something in the module's own look. See drawCard for what goes in it. */
export const sayCard = (actor, card, data = {}) => say(actor, drawCard({ img: imageOf(actor, card.title), ...card }), data);

/** @param {string} text  HTML. The title isn't. */
export const sayLine = (actor, title, text, data = {}) => sayCard(actor, { title, text }, data);

export const list = lines => `<ul>${lines.map(l => `<li>${l}</li>`).join("")}</ul>`;
export const escape = text => foundry.utils.escapeHTML?.(String(text ?? "")) ?? String(text ?? "");

export function hitPoints(actor) {
  const { value, temp } = actor.system.attributes.hp;
  return { value, temp: temp ?? 0 };
}

/** What an actor's hit points were and are now, as lines for a card. */
export function hitPointRows(actor, before) {
  const now = hitPoints(actor);
  const row = (label, key) => (before[key] === now[key] ? { label, value: now[key], note: "no change" }
    : { label, was: before[key], value: now[key] });
  return [row("Hit points", "value"), ...(before.temp === now.temp ? [] : [row("Temporary hit points", "temp")])];
}

/** Resolves to the lines that show it. */
export async function restore(actor, amount) {
  const before = hitPoints(actor);
  await actor.applyDamage(-amount);
  return hitPointRows(actor, before);
}

export async function heal(actor, amount, title, img = imageOf(actor, title)) {
  if ( amount <= 0 ) return;
  const rows = await restore(actor, amount);
  await sayCard(actor, { title, img, subtitle: "Hit points regained", total: `+${amount}`, rows });
}

/* -------------------------------------------- */
/*  Asking                                      */
/* -------------------------------------------- */

/** What every question has in common. */
const LOOK = { classes: ["blood-hunter-ask"], position: { width: 420 }, rejectClose: false };
const windowOf = title => ({ title, icon: "fa-solid fa-droplet" });

/** Put a picture in front of a button's label, and what is worth knowing about the choice behind it. */
function dressButton(button, { label, hint, img }) {
  if ( !button || (!hint && (img === undefined)) ) return;
  button.classList.add("blood-hunter-choice");
  button.replaceChildren(...[img === undefined ? null : picture(img), el("span", "label", label), hint ? el("span", "hint", hint) : null]
    .filter(Boolean));
}

/**
 * Show a question on this client. Resolves to the chosen action, or null if it was closed or timed out.
 * @param {object} question
 * @param {string} question.title
 * @param {string} question.content  HTML.
 * @param {{action: string, label: string, hint?: string, img?: string, default?: boolean}[]} question.buttons  Plain text.
 * @param {number} [question.timeout]  Seconds to wait before taking no answer as "no".
 */
export async function ask({ title, content = "", buttons, timeout = 0 }) {
  const { DialogV2 } = foundry.applications.api;
  const id = `blood-hunter-ask-${foundry.utils.randomID()}`;
  let timer;
  if ( timeout ) timer = setTimeout(() => foundry.applications.instances.get(id)?.close(), timeout * 1000);
  try {
    return await DialogV2.wait({
      ...LOOK, id, content,
      window: windowOf(title),
      buttons: buttons.map(({ action, label, default: first }, i) => ({ action, label, icon: "", default: first ?? (i === 0) })),
      render: (event, dialog) => {
        for ( const b of buttons ) dressButton(dialog.element.querySelector(`button[data-action="${b.action}"]`), b);
      }
    }) ?? null;
  } finally {
    clearTimeout(timer);
  }
}

export const confirm = async (title, content, { yes = "Yes", no = "No", timeout = 0 } = {}) => (await ask({
  title, content, timeout, buttons: [{ action: "yes", label: yes }, { action: "no", label: no }]
})) === "yes";

/** Show a form in the same look. Resolves to {name: value}, or null. */
export const askForm = ({ title, content, ok, width = 420 }) => foundry.applications.api.DialogV2.input({
  ...LOOK, content, window: windowOf(title), position: { width }, ok
});

/**
 * Pick one thing from a list. One option needs no question.
 * @param {{value: string, label: string, hint?: string, img?: string}[]} options  Plain text.
 */
export async function choose(title, content, options, { always = false, timeout = 0 } = {}) {
  if ( !options.length ) return null;
  if ( (options.length === 1) && !always ) return options[0].value;
  if ( options.length <= 6 ) {
    const answer = await ask({ title, content, timeout, buttons: options.map((o, i) => ({ ...o, action: `pick${i}` })) });
    return answer?.startsWith("pick") ? options[Number(answer.slice(4))].value : null;
  }
  const picked = await pickMany(title, content, [{ name: "choice", options }]);
  return picked?.choice ?? null;
}

/** One dropdown per field, with options like those of choose. Resolves to {name: value}, or null. */
export async function pickMany(title, content, fields, { ok = "OK" } = {}) {
  const row = ({ name, label = "", options, value = "" }) => `
    <div class="form-group">${label ? `<label>${label}</label>` : ""}
      <div class="form-fields"><select name="${name}">${options.map(o => `
        <option value="${escape(o.value)}" ${o.value === value ? "selected" : ""}>${escape(o.label)}${o.hint ? ` (${escape(o.hint)})` : ""}</option>`).join("")}
      </select></div>
    </div>`;
  return askForm({ title, content: `${content}${fields.map(row).join("")}`, ok: { label: ok } });
}

/**
 * Tick things in a list. Resolves to the values that are ticked, or null if it was closed.
 * @param {string} content  HTML.
 * @param {{value: string, label: string, img?: string, ticked?: boolean}[]} options  Plain text.
 */
export async function tick(title, content, options, { ok }) {
  const boxes = options.map(({ value, label, img, ticked = false }) => {
    const box = document.createElement("input");
    box.type = "checkbox";
    box.name = value;
    box.toggleAttribute("checked", ticked);
    return el("label", "tick", box, img === undefined ? null : picture(img), el("span", "label", label));
  });
  const picked = await askForm({ title, content: content + el("div", "grid", ...boxes).outerHTML, ok: { label: ok } });
  return picked ? options.map(o => o.value).filter(value => picked[value]) : null;
}

/** Tick creatures in a list. Resolves to the ticked tokens, or null if it was closed. */
export async function pickCreatures(title, question, tokens, { ok, ticked }) {
  const ids = await tick(title, `<p>${question}</p>`, tokens.map(t => ({
    value: t.id, label: nameOf(t), img: t.document.texture.src, ticked: ticked(t)
  })), { ok });
  return ids && tokens.filter(t => ids.includes(t.id));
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

/** Whether something can't be used on these tokens for want of a GM. Says so, for a check before anything is spent. */
export function lacksGM(tokens) {
  if ( game.users.activeGM || tokens.every(t => t.actor?.isOwner) ) return false;
  ui.notifications.warn("A GM needs to be connected before you can use this on a creature you don't control.");
  return true;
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

/** Looked up from the top, because the effects of a token that was deleted are still in its own list. */
const exists = effect => !!fromUuidSync(effect?.uuid ?? "", { strict: false });
export const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

/** Deletions this client is waiting for, by uuid. */
const leaving = new Map();

/** Delete an effect unless something else already has, or is doing it at the same moment. */
async function removeQuietly(effect) {
  if ( !exists(effect) ) return;
  const { uuid } = effect;
  if ( !leaving.has(uuid) ) leaving.set(uuid, effect.delete().finally(() => leaving.delete(uuid)));
  try {
    await leaving.get(uuid);
  } catch(err) {
    await pause(250);
    if ( exists(effect) ) throw err;
  }
}

/** The plain condition effects the system and DAE keep in step with an actor's other effects and immunities. */
export const isCondition = effect => /^dnd5e[a-z]+0*$/i.test(effect.id);

/** Names for a list, as plain text. A condition isn't named next to the effect that causes it. */
export function named(effects) {
  const causes = effects.filter(e => !isCondition(e));
  return (causes.length ? causes : effects).map(e => e.name);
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

/** What damage dealt by this module was for, by workflow. Midi-QOL doesn't keep the flavor it is given. */
const dealt = new WeakMap();
export const dealtFor = workflow => dealt.get(workflow) ?? null;

/**
 * Deal damage through Midi-QOL, so it is applied or shown the way the table has Midi-QOL set up. Resolves once that is
 * done, because Midi-QOL loses one of two amounts dealt to the same creature at the same time.
 */
export async function dealDamage(source, targetToken, formula, type, title) {
  const roll = await new CONFIG.Dice.DamageRoll(String(formula), source.getRollData(), { type }).evaluate();
  let workflow, hook;
  const done = new Promise(resolve => {
    hook = Hooks.on("midi-qol.RollComplete", finished => { if ( finished === workflow ) resolve(); });
  });
  workflow = new MidiQOL.DamageOnlyWorkflow(source, tokenFor(source), roll.total, type, [targetToken], roll, {
    flavor: title, itemCardUuid: "new"
  });
  dealt.set(workflow, title);
  // The card is for the creature that takes the damage, not for whoever this user has targeted
  const { actor } = targetToken;
  const label = Hooks.on("dnd5e.preCreateUsageMessage", (activity, message) => {
    if ( activity.uuid !== workflow.activity.uuid ) return;
    foundry.utils.setProperty(message, "data.flags.dnd5e.targets", [{
      name: targetToken.name, img: actor.img, uuid: actor.uuid, ac: actor.system.attributes?.ac?.value ?? null
    }]);
  });
  await Promise.race([done, pause(5000)]);
  Hooks.off("midi-qol.RollComplete", hook);
  Hooks.off("dnd5e.preCreateUsageMessage", label);
  return workflow;
}
