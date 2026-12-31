/**
 * Bring blood hunters made with an earlier version of the module up to date.
 */
import {
  BH_CLASS, MODULE_ID, bhFlag, bhLevel, checksSaves, guarded, hasFeature, isBH, list, midiConfig, report, setting
} from "./core.js";
import { matchCastingAbility } from "./profane.js";
import { drawCard } from "./receipt.js";

const SYNCED_TYPES = new Set(["feat", "weapon"]);
const LEVELLED_TYPES = new Set(["class", "subclass"]);
const WEAPON_FIELDS = ["damage", "properties", "type", "range", "proficient"];

/** Effects earlier versions put on features and this one no longer has. */
const RETIRED_EFFECTS = new Set(["AkDDUDk4oOsTWdkG", "lJGEooes2pQ5Ef4g", "7gQJZalwofCu5Ogf", "WiixcZpQUMTuAEz4"]);

/** A picture for the Order of the Ghostslayer that Foundry doesn't have. */
const LOST_ICON = "icons/magic/holy/sword-glow-holy-white.webp";

let compendiumIndex = null;

async function getCompendiumIndex() {
  if ( compendiumIndex ) return compendiumIndex;
  compendiumIndex = new Map();
  for ( const pack of game.packs ) {
    if ( (pack.metadata.packageName !== MODULE_ID) || (pack.documentName !== "Item") ) continue;
    for ( const entry of await pack.getIndex({ fields: ["system.identifier", "type"] }) ) {
      const identifier = entry.system?.identifier;
      if ( identifier ) compendiumIndex.set(`${entry.type}.${identifier}`, entry.uuid ?? `Compendium.${pack.collection}.Item.${entry._id}`);
    }
  }
  return compendiumIndex;
}

const sourceFor = async (index, type, identifier) => {
  const uuid = index.get(`${type}.${identifier}`);
  return uuid ? fromUuid(uuid) : null;
};

/** Features other classes have as well, under the same identifier. */
const SHARED = new Set(["fighting-style", "extra-attack"]);

/** Whether a feature is the blood hunter's own. */
function isOurs(item) {
  if ( !SHARED.has(item.system.identifier) ) return true;
  const [owner] = (item.getFlag("dnd5e", "advancementOrigin") ?? "").split(".");
  const granter = item.actor.items.get(owner);
  if ( granter ) return granter.system.identifier === BH_CLASS;
  const from = item._stats.compendiumSource ?? item.getFlag("dnd5e", "sourceId") ?? "";
  return from.startsWith(`Compendium.${MODULE_ID}.`);
}

/* -------------------------------------------- */
/*  Features                                    */
/* -------------------------------------------- */

/** Refresh one feature or weapon. Keeps uses spent and whether each effect is on. */
async function syncFeature(item, src) {
  const update = {
    _id: item.id,
    "system.description.value": src.system.description?.value ?? "",
    "system.activities": src.system.activities ?? {}
  };
  const current = item._source.system.activities ?? {};
  for ( const [id, activity] of Object.entries(current) ) {
    if ( !(id in update["system.activities"]) ) update[`system.activities.-=${id}`] = null;
    else if ( activity.uses?.spent ) update["system.activities"][id].uses.spent = activity.uses.spent;
  }
  if ( src.system.uses ) {
    update["system.uses.max"] = src.system.uses.max;
    update["system.uses.recovery"] = src.system.uses.recovery;
  }
  if ( item.type === "feat" ) {
    for ( const field of ["requirements", "type", "properties", "prerequisites"] ) update[`system.${field}`] = src.system[field];
  }
  else for ( const field of WEAPON_FIELDS ) update[`system.${field}`] = src.system[field];
  await item.update(update);

  const updates = [];
  const creates = [];
  const wanted = new Set((src.effects ?? []).map(e => e._id));
  for ( const effect of src.effects ?? [] ) {
    // By name only for an effect that isn't one of the others, as two effects of a feature can share a name
    const existing = item.effects.get(effect._id) ?? item.effects.find(e => (e.name === effect.name) && !wanted.has(e.id));
    const { _id, disabled, _stats, ...rest } = effect;
    if ( !existing ) {
      creates.push(effect);
      continue;
    }
    const flags = effect.flags?.[MODULE_ID] ?? {};
    const stale = Object.keys(existing.flags[MODULE_ID] ?? {}).filter(k => !(k in flags)).map(k => [`flags.${MODULE_ID}.-=${k}`, null]);
    updates.push({ ...rest, ...Object.fromEntries(stale), _id: existing.id });
  }
  const retired = item.effects.filter(e => RETIRED_EFFECTS.has(e.id)).map(e => e.id);
  if ( updates.length ) await item.updateEmbeddedDocuments("ActiveEffect", updates);
  if ( creates.length ) await item.createEmbeddedDocuments("ActiveEffect", creates, { keepId: true });
  if ( retired.length ) await item.deleteEmbeddedDocuments("ActiveEffect", retired);
}

/* -------------------------------------------- */
/*  Class and subclass                          */
/* -------------------------------------------- */

/** What one choice allows up to the character's level, and what has been picked for it. */
function choiceState(actor, { configuration, value }) {
  const swapped = new Set(Object.values(value?.replaced ?? {}).map(r => r.original));
  const levels = Object.entries(configuration.choices).filter(([level]) => Number(level) <= bhLevel(actor)).map(([level, { count }]) => {
    // A pick that was swapped later still fills its place, and what it was swapped for doesn't take up another
    const filled = Object.keys(value?.added?.[level] ?? {})
      .filter(id => (id !== value.replaced?.[level]?.replacement) && (actor.items.has(id) || swapped.has(id))).length;
    return { level: Number(level), count: count ?? 0, filled };
  });
  return { levels, open: levels.reduce((sum, l) => sum + Math.max(0, l.count - l.filled), 0) };
}

/** Things on the sheet that belong to a choice but were put there by hand, so no advancement knows about them. */
function looseFor(actor, { configuration }, index) {
  const loose = actor.items.filter(i => (i.type === configuration.type) && !i.getFlag("dnd5e", "advancementOrigin")
    && !i.getFlag("dnd5e", "cachedFor"));
  if ( configuration.type === "spell" ) {
    // Another class's spells can't be told apart
    if ( Object.values(actor.classes).filter(c => c.spellcasting && (c.spellcasting.progression !== "none")).length > 1 ) return [];
    const cantrips = String(configuration.restriction?.level) === "0";
    return loose.filter(i => (i.system.level === 0) === cantrips);
  }
  const pool = new Set(Array.from(configuration.pool ?? [], p => p.uuid));
  return loose.filter(i => pool.has(index.get(`${i.type}.${i.system.identifier}`)));
}

/** Count features and spells that were dragged onto the sheet as the picks they are, so nobody is asked to pick them again. */
async function adoptLoose(item, index) {
  const { actor } = item;
  const updates = [];
  const advancement = item.toObject().system.advancement;
  for ( const data of advancement.filter(a => a.type === "ItemChoice") ) {
    const loose = looseFor(actor, data, index);
    const { levels } = choiceState(actor, data);
    for ( const { level, count, filled } of levels ) {
      for ( const pick of loose.splice(0, Math.max(0, count - filled)) ) {
        const uuid = pick._stats.compendiumSource ?? pick.getFlag("dnd5e", "sourceId") ?? index.get(`${pick.type}.${pick.system.identifier}`) ?? pick.uuid;
        data.value.added = { ...(data.value.added ?? {}), [level]: { ...(data.value.added?.[level] ?? {}), [pick.id]: uuid } };
        const origin = `${item.id}.${data._id}`;
        updates.push({ _id: pick.id, "flags.dnd5e": { sourceId: uuid, advancementOrigin: origin, advancementRoot: origin } });
      }
    }
  }
  if ( !updates.length ) return;
  await item.update({ "system.advancement": advancement });
  await actor.updateEmbeddedDocuments("Item", updates);
}

/**
 * Bring the advancements of a class or order up to date and keep every choice already made. Choices that used to be one
 * advancement per level are now one advancement with several levels, so their picks are moved over.
 */
async function syncAdvancement(item, src) {
  const existing = item.toObject().system.advancement ?? [];
  const wanted = new Set(src.system.advancement.map(a => a._id));
  const moved = {};

  const advancement = src.system.advancement.map(source => {
    const current = existing.find(a => a._id === source._id);
    const merged = { ...source, value: current?.value ?? source.value };
    if ( source.type !== "ItemChoice" ) return merged;
    const added = { ...(merged.value?.added ?? {}) };
    const replaced = { ...(merged.value?.replaced ?? {}) };
    for ( const old of existing ) {
      if ( (old.type !== "ItemChoice") || wanted.has(old._id) || (old.title !== source.title) ) continue;
      for ( const [level, items] of Object.entries(old.value?.added ?? {}) ) {
        added[level] = { ...(added[level] ?? {}), ...items };
      }
      Object.assign(replaced, old.value?.replaced ?? {});
      moved[old._id] = source._id;
    }
    return { ...merged, value: { ...merged.value, added, replaced } };
  });
  advancement.push(...existing.filter(a => !wanted.has(a._id) && !(a._id in moved)));

  const update = {
    "system.advancement": advancement,
    "system.description.value": src.system.description.value
  };
  if ( item.type === "class" ) update["system.primaryAbility"] = src.system.primaryAbility;
  await item.update(update);

  const remapped = [];
  for ( const other of item.actor.items ) {
    const flags = other.flags.dnd5e ?? {};
    const changes = {};
    for ( const key of ["advancementOrigin", "advancementRoot"] ) {
      const [owner, id] = (flags[key] ?? "").split(".");
      if ( (owner === item.id) && moved[id] ) changes[`flags.dnd5e.${key}`] = `${owner}.${moved[id]}`;
    }
    if ( !foundry.utils.isEmpty(changes) ) remapped.push({ _id: other.id, ...changes });
  }
  if ( remapped.length ) await item.actor.updateEmbeddedDocuments("Item", remapped);
}

/** Choices the character's level allows and that haven't been made. */
function openChoices(actor) {
  const open = [];
  for ( const item of actor.items.filter(i => LEVELLED_TYPES.has(i.type)) ) {
    if ( (item.type === "class" ? item.system.identifier : item.system.classIdentifier) !== BH_CLASS ) continue;
    for ( const advancement of Object.values(item.advancement?.byId ?? {}) ) {
      if ( advancement.type !== "ItemChoice" ) continue;
      const left = choiceState(actor, advancement).open;
      if ( left > 0 ) open.push(`${advancement.title} (${left})`);
    }
  }
  return open;
}

/* -------------------------------------------- */
/*  Running effects                             */
/* -------------------------------------------- */

/** How this version would have marked a brand, Rite of the Dawn or mutagen that an earlier one started. */
function currentFlags(effect) {
  const own = effect.flags?.[MODULE_ID] ?? {};
  if ( own.key ) return null;
  if ( own.brandedBy ) return { key: "branded", source: own.brandedBy };
  if ( own.dawnAura ) return { key: "dawn", rite: own.dawnAura, source: effect.parent.uuid };
  const origin = fromUuidSync(effect.origin ?? "", { strict: false });
  const item = origin instanceof Item ? origin : origin?.item;
  const identifier = item?.actor === effect.parent ? item.system.identifier : null;
  if ( !identifier?.startsWith("mutagen-") ) return null;
  return { key: "mutagen-boon", mutagen: identifier.slice("mutagen-".length), source: effect.parent.uuid, endsOnRest: true };
}

async function syncEffects(actor) {
  const updates = actor.effects.map(e => ({ _id: e.id, flags: { [MODULE_ID]: currentFlags(e) } })).filter(u => u.flags[MODULE_ID]);
  if ( updates.length ) await actor.updateEmbeddedDocuments("ActiveEffect", updates);
}

/** Every actor in the world, and those of unlinked tokens in every scene. */
function* allActors() {
  yield* game.actors;
  for ( const scene of game.scenes ) {
    for ( const token of scene.tokens ) if ( !token.actorLink && token.actor ) yield token.actor;
  }
}

/* -------------------------------------------- */
/*  Whole characters                            */
/* -------------------------------------------- */

/** Refresh a blood hunter from the module's compendiums. */
export async function syncActor(actor, { notify = false } = {}) {
  if ( !isBH(actor) || !actor.isOwner ) return { updated: [], added: [], open: [] };
  const index = await getCompendiumIndex();
  const updated = [];
  const added = [];

  for ( const item of [...actor.items] ) {
    const feature = SYNCED_TYPES.has(item.type);
    if ( (!feature && !LEVELLED_TYPES.has(item.type)) || !isOurs(item) ) continue;
    const source = await sourceFor(index, item.type, item.system.identifier);
    if ( !source ) continue;
    if ( feature ) await syncFeature(item, source.toObject());
    else await syncAdvancement(item, source.toObject());
    if ( item.img === LOST_ICON ) await item.update({ img: source.img });
    updated.push(item.name);
  }

  // Features added in later versions of the module
  if ( hasFeature(actor, "ly-hybrid-transformation") && !hasFeature(actor, "ly-predatory-strikes") ) {
    const source = await sourceFor(index, "weapon", "ly-predatory-strikes");
    if ( source ) {
      await actor.createEmbeddedDocuments("Item", [game.items.fromCompendium(source)]);
      added.push(source.name);
    }
  }
  if ( !actor.system.tools?.alchemist ) {
    await actor.update({ "system.tools.alchemist": { value: 1, ability: "int" } });
    added.push("proficiency with alchemist's supplies");
  }
  await matchCastingAbility(actor);
  for ( const item of actor.items.filter(i => LEVELLED_TYPES.has(i.type) && index.has(`${i.type}.${i.system.identifier}`)) ) {
    await adoptLoose(item, index);
  }
  await syncEffects(actor);

  const open = openChoices(actor);
  if ( notify ) {
    ui.notifications.info(`${actor.name}: updated ${updated.length} Blood Hunter features`
      + (added.length ? `, added ${added.join(", ")}` : "") + ".");
    if ( open.length ) ui.notifications.info(`${actor.name} has choices to make: ${open.join(", ")}.`);
  }
  return { updated, added, open };
}

async function syncWorld(version) {
  const rows = [];
  let anyOpen = false;
  for ( const actor of allActors() ) await guarded(`Updating the effects on ${actor.name}`, syncEffects)(actor);
  for ( const actor of game.actors ) {
    if ( !isBH(actor) ) continue;
    try {
      const { updated, added, open } = await syncActor(actor);
      anyOpen ||= open.length > 0;
      const detail = [added.length ? `Added ${added.join(", ")}.` : "", open.length ? `Choices still to make: ${open.join(", ")}.` : ""];
      rows.push({ label: actor.name, value: `${updated.length} refreshed`, detail: detail.filter(Boolean).join(" ") });
    } catch(err) {
      report(`Could not update ${actor.name}`, err);
      rows.push({ label: actor.name, value: "Failed", detail: "The reason is in the console." });
    }
  }
  await game.settings.set(MODULE_ID, "syncedVersion", version);
  if ( !rows.length ) return;
  await ChatMessage.create({
    whisper: ChatMessage.getWhisperRecipients("GM"),
    content: drawCard({
      title: `Blood Hunter ${version}`, text: "The features on your Blood Hunters were updated.", rows,
      notes: [anyOpen ? `To make a missing choice, unlock the character sheet, open the Features tab, and use <em>Modify Choices</em> on
        the class level it belongs to.` : ""]
    })
  });
}

/* -------------------------------------------- */
/*  Midi-QOL settings                           */
/* -------------------------------------------- */

/** What the automation leans on. Only settings still at Midi-QOL's "do nothing" default are suggested. */
const SUGGESTED = {
  autoCheckHit: { off: "none", value: "all", text: "Check whether attacks hit" },
  autoCheckSaves: { off: "none", value: "all", text: "Roll and check saving throws" },
  autoApplyDamage: { off: "none", value: "yesCard", text: "Apply damage" },
  autoItemEffects: { off: "off", value: "applyRemove", text: "Apply effects such as Frightened after a failed save" }
};

const missingSettings = () => Object.entries(SUGGESTED).filter(([key, s]) => midiConfig()[key] === s.off);

async function suggestMidiSettings() {
  if ( setting("midiAdvice", false) || !missingSettings().length ) return;
  await game.settings.set(MODULE_ID, "midiAdvice", true);
  const savesByHand = checksSaves() ? "" : `<p>If you would rather keep rolling saves yourself, use the button on the chat card. The
    module sees how that roll went, and puts a curse on the creature or ends it.</p>`;
  await ChatMessage.create({
    whisper: ChatMessage.getWhisperRecipients("GM"),
    flags: { [MODULE_ID]: { midiAdvice: true } },
    content: drawCard({
      title: "Blood Hunter", text: `Midi-QOL isn't set to do these things for you, so parts of the class will need a click or a manual
        roll.`,
      body: `${list(missingSettings().map(([, s]) => s.text))}${savesByHand}<p>Turning them on affects every character in the world.</p>
        <button type="button" data-blood-hunter="midi">Turn these on</button>`
    })
  });
}

Hooks.on("renderChatMessageHTML", (message, html) => {
  if ( !bhFlag(message, "midiAdvice") ) return;
  html.querySelector("[data-blood-hunter=midi]")?.addEventListener("click", async event => {
    if ( !game.user.isGM ) return;
    event.currentTarget.disabled = true;
    const changes = Object.fromEntries(missingSettings().map(([key, s]) => [key, s.value]));
    await game.settings.set("midi-qol", "ConfigSettings", { ...game.settings.get("midi-qol", "ConfigSettings"), ...changes });
    ui.notifications.info("Midi-QOL now does these things. You can change them again in its settings.");
  });
});

Hooks.once("ready", async () => {
  if ( !game.user.isActiveGM ) return;
  const version = game.modules.get(MODULE_ID)?.version ?? "";
  if ( setting("autoSyncFeatures", true) && (setting("syncedVersion", "") !== version) ) await syncWorld(version);
  if ( game.actors.some(isBH) ) await suggestMidiSettings();
});
