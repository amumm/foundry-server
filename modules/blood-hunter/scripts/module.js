const MODULE_ID = "blood-hunter";
const BH_CLASS = "blood-hunter";

const ALL_DAMAGE_TYPES = [
  "acid", "bludgeoning", "cold", "fire", "force", "lightning", "necrotic", "piercing", "poison", "psychic",
  "radiant", "slashing", "thunder"
];

/* -------------------------------------------- */
/*  Setup                                       */
/* -------------------------------------------- */

Hooks.once("init", () => {
  const subtypes = CONFIG.DND5E.featureTypes.class.subtypes;
  subtypes.bloodCurse = "Blood Curse";
  subtypes.crimsonRite = "Crimson Rite";
  subtypes.mutagen = "Mutagen";
  subtypes.orderFeature = "Blood Hunter Order Feature";

  // Must be registered before dnd5e builds its spellcasting models during i18nInit
  const pact = CONFIG.DND5E.spellcasting?.pact;
  if ( pact?.progression ) pact.progression.profaneSoul = { label: "Profane Soul", divisor: 1 };

  registerSettings();
  wrapGetRollData();
  wrapAttackData();
  wrapUnarmedAbilities();
  globalThis.BloodHunter = BloodHunter;
});

Hooks.once("i18nInit", () => {
  const pact = CONFIG.DND5E.spellcasting?.pact;
  if ( typeof pact?.computeProgression !== "function" ) return;
  const original = pact.computeProgression.bind(pact);
  pact.computeProgression = (progression, actor, cls, spellcasting, count) => {
    if ( spellcasting?.progression !== "profaneSoul" ) return original(progression, actor, cls, spellcasting, count);
    const hasWarlock = (actor?.classes?.warlock?.system?.levels ?? 0) > 0;
    progression.pact = (progression.pact ?? 0) + profaneSoulPactLevel(spellcasting.levels ?? 0, hasWarlock);
  };
});

function profaneSoulPactLevel(level, hasWarlock) {
  if ( hasWarlock ) return Math.floor(level / 3);
  if ( level >= 19 ) return 7;
  if ( level >= 13 ) return 5;
  if ( level >= 7 ) return 3;
  if ( level >= 6 ) return 2;
  if ( level >= 3 ) return 1;
  return 0;
}

function wrapGetRollData() {
  function addHemocraft(data) {
    if ( !this.classes?.[BH_CLASS] ) return data;
    const ability = this.flags?.[MODULE_ID]?.hemocraftAbility === "wis" ? "wis" : "int";
    const abilityData = this.system.abilities?.[ability];
    // Prefer prepared mod; fall back to score so early prepareDerivedData (before
    // prepareAbilities) still resolves Dark Augmentation and similar formulas.
    const mod = Number.isFinite(abilityData?.mod)
      ? abilityData.mod
      : Math.floor(((abilityData?.value ?? 10) - 10) / 2);
    const prof = this.system.attributes?.prof ?? 0;
    const die = this.system.scale?.[BH_CLASS]?.["hemocraft-die"];
    data.hemocraft = {
      ability,
      mod,
      dc: 8 + prof + mod,
      die: die?.formula ?? "1d4",
      faces: die?.faces ?? 4,
      maledictBonus: Number(this.flags?.[MODULE_ID]?.maledictBonus ?? 0) || 0
    };
    data.lycan = lycanData(this);
    return data;
  }

  const target = "CONFIG.Actor.documentClass.prototype.getRollData";
  if ( globalThis.libWrapper ) {
    libWrapper.register(MODULE_ID, target, function(wrapped, ...args) {
      return addHemocraft.call(this, wrapped(...args));
    }, "WRAPPER");
  } else {
    const proto = CONFIG.Actor.documentClass.prototype;
    const original = proto.getRollData;
    proto.getRollData = function(...args) {
      return addHemocraft.call(this, original.apply(this, args));
    };
  }
}

/* -------------------------------------------- */
/*  Helpers                                     */
/* -------------------------------------------- */

function isBH(actor) {
  return !!actor?.classes?.[BH_CLASS];
}

function bhLevel(actor) {
  return actor?.classes?.[BH_CLASS]?.system?.levels ?? 0;
}

function hasFeature(actor, identifier) {
  return actor?.items?.some(i => i.system?.identifier === identifier) ?? false;
}

function bhFlag(actor, key) {
  return actor?.flags?.[MODULE_ID]?.[key];
}

function riteOn(item) {
  return item?.effects?.find(e => e.flags?.[MODULE_ID]?.rite && !e.disabled) ?? null;
}

function hasActiveRite(actor) {
  return actor?.items?.some(i => i.type === "weapon" && riteOn(i)) ?? false;
}

function hemocraft(actor) {
  return actor.getRollData().hemocraft ?? { mod: 0, die: "1d4", faces: 4 };
}

function firstToken(set) {
  if ( !set ) return null;
  for ( const t of set ) return t;
  return null;
}

function tokenFor(actor) {
  return actor?.getActiveTokens?.()?.[0] ?? null;
}

function distanceBetween(a, b) {
  if ( !a || !b ) return Infinity;
  if ( globalThis.MidiQOL?.computeDistance ) return MidiQOL.computeDistance(a, b);
  return canvas.grid.measurePath([a.center, b.center]).distance;
}

async function confirm(title, content) {
  const DialogV2 = foundry.applications?.api?.DialogV2;
  if ( DialogV2 ) return DialogV2.confirm({ window: { title }, content, rejectClose: false });
  return Dialog.confirm({ title, content });
}

async function gmCreateEffects(actor, effects) {
  if ( actor.isOwner ) return actor.createEmbeddedDocuments("ActiveEffect", effects);
  return MidiQOL?.socket?.().executeAsGM("createEffects", { actorUuid: actor.uuid, effects, options: {} });
}

async function gmDeleteEffects(uuids) {
  if ( !uuids.length ) return;
  const owned = [];
  const remote = [];
  for ( const uuid of uuids ) {
    const effect = fromUuidSync(uuid);
    if ( effect?.isOwner ) owned.push(effect);
    else remote.push(uuid);
  }
  for ( const effect of owned ) await effect.delete();
  if ( remote.length ) await MidiQOL?.socket?.().executeAsGM("deleteEffectsByUuid", { effectsToDelete: remote, options: {} });
}

async function healActor(actor, amount, flavor) {
  if ( amount <= 0 ) return;
  await actor.applyDamage(-amount);
  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    content: `<p><strong>${flavor}:</strong> ${actor.name} regains ${amount} hit points.</p>`
  });
}

/* -------------------------------------------- */
/*  Crimson rites                               */
/* -------------------------------------------- */

Hooks.on("createActiveEffect", async (effect, options, userId) => {
  if ( userId !== game.user.id ) return;
  const rite = effect.flags?.[MODULE_ID]?.rite;
  const weapon = effect.parent;
  if ( !rite || !(weapon instanceof Item) ) return;

  const others = weapon.effects.filter(e => (e.id !== effect.id) && e.flags?.[MODULE_ID]?.rite);
  if ( others.length ) await weapon.deleteEmbeddedDocuments("ActiveEffect", others.map(e => e.id));

  if ( rite === "dawn" && weapon.actor ) await startDawn(weapon.actor, effect);
});

Hooks.on("deleteActiveEffect", async (effect, options, userId) => {
  if ( userId !== game.user.id ) return;
  if ( effect.flags?.[MODULE_ID]?.rite === "dawn" && effect.parent?.actor ) await endDawn(effect.parent.actor, effect);
});

async function startDawn(actor, riteEffect) {
  await actor.createEmbeddedDocuments("ActiveEffect", [{
    name: "Rite of the Dawn",
    img: riteEffect.img,
    origin: riteEffect.uuid,
    changes: [{ key: "system.traits.dr.value", mode: CONST.ACTIVE_EFFECT_MODES.ADD, value: "necrotic" }],
    flags: { [MODULE_ID]: { dawnAura: riteEffect.uuid } }
  }]);
  for ( const token of actor.getActiveTokens(false, true) ) {
    if ( !token.isOwner ) continue;
    await token.setFlag(MODULE_ID, "lightBeforeDawn", token.light.toObject());
    await token.update({ light: { bright: 20, dim: 40 } });
  }
}

async function endDawn(actor, riteEffect) {
  const auras = actor.effects.filter(e => e.flags?.[MODULE_ID]?.dawnAura === riteEffect.uuid);
  if ( auras.length ) await actor.deleteEmbeddedDocuments("ActiveEffect", auras.map(e => e.id));
  for ( const token of actor.getActiveTokens(false, true) ) {
    const previous = token.getFlag(MODULE_ID, "lightBeforeDawn");
    if ( !previous || !token.isOwner ) continue;
    await token.update({ light: previous });
    await token.unsetFlag(MODULE_ID, "lightBeforeDawn");
  }
}

async function clearRites(actor) {
  for ( const item of actor.items ) {
    if ( item.type !== "weapon" ) continue;
    const rites = item.effects.filter(e => e.flags?.[MODULE_ID]?.rite);
    if ( rites.length ) await item.deleteEmbeddedDocuments("ActiveEffect", rites.map(e => e.id));
  }
}

Hooks.on("dnd5e.restCompleted", async (actor) => {
  if ( isBH(actor) && actor.isOwner ) await clearRites(actor);
});

/* -------------------------------------------- */
/*  Rite Revival                                */
/* -------------------------------------------- */

Hooks.on("preUpdateActor", (actor, changes, options, userId) => {
  if ( userId !== game.user.id ) return;
  const newHp = foundry.utils.getProperty(changes, "system.attributes.hp.value");
  if ( (newHp === undefined) || (newHp > 0) ) return;
  if ( (actor.system.attributes.hp.value <= 0) || !hasFeature(actor, "gs-rite-revival") || !hasActiveRite(actor) ) return;
  foundry.utils.setProperty(changes, "system.attributes.hp.value", 1);
  options.bloodHunterRiteRevival = true;
});

Hooks.on("updateActor", async (actor, changes, options, userId) => {
  if ( (userId !== game.user.id) || !options.bloodHunterRiteRevival ) return;
  await clearRites(actor);
  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    content: `<p><strong>Rite Revival:</strong> ${actor.name}'s crimson rites end and they drop to 1 hit point instead.</p>`
  });
});

/* -------------------------------------------- */
/*  Blood Curse of Exposure                     */
/* -------------------------------------------- */

Hooks.on("dnd5e.preCalculateDamage", (actor, damages, options) => {
  if ( !bhFlag(actor, "exposure") || (options.ignore === true) ) return;
  options.ignore = { ...(options.ignore ?? {}), resistance: true };
});

/* -------------------------------------------- */
/*  Great Weapon Fighting                       */
/* -------------------------------------------- */

Hooks.on("dnd5e.preRollDamageV2", (config) => {
  const activity = config.subject;
  const item = activity?.item;
  if ( !bhFlag(activity?.actor, "greatWeaponFighting") || (item?.type !== "weapon") ) return;
  if ( activity.actionType !== "mwak" ) return;
  const mode = config.attackMode ?? config.rolls?.[0]?.options?.attackMode ?? "";
  const twoHanded = (mode === "twoHanded") || (!mode && item.system.properties?.has("two"));
  if ( !twoHanded ) return;
  for ( const roll of config.rolls ?? [] ) {
    roll.parts = (roll.parts ?? []).map(p => String(p).replace(/\b(\d+)d(\d+)\b(?!r)/g, "$1d$2r<3"));
  }
});

/* -------------------------------------------- */
/*  Turn start: Lycan regeneration, Bloodlust,   */
/*  Reconstruction mutagen                      */
/* -------------------------------------------- */

Hooks.on("combatTurnChange", async (combat, prior, current) => {
  if ( !game.user.isActiveGM ) return;
  const actor = combat.combatants.get(current.combatantId)?.actor;
  if ( !isBH(actor) ) return;

  const hp = actor.system.attributes.hp;
  const belowHalf = () => (actor.system.attributes.hp.value >= 1) && (actor.system.attributes.hp.value < hp.max / 2);
  const hybrid = !!bhFlag(actor, "lycanHybrid");

  if ( hybrid && bhFlag(actor, "lycanRegen") && belowHalf() ) {
    await healActor(actor, Math.max(1, 1 + (actor.system.abilities.con?.mod ?? 0)), "Lycan Regeneration");
  }
  if ( bhFlag(actor, "mutagenReconstruction") && belowHalf() ) {
    await healActor(actor, actor.system.attributes.prof ?? 2, "Reconstruction Mutagen");
  }

  if ( hybrid && (actor.system.attributes.hp.value < hp.max / 2) ) await rollBloodlust(actor);
});

async function rollBloodlust(actor) {
  const concentrating = actor.statuses?.has("concentrating");
  let failed = concentrating;
  if ( !concentrating ) {
    const advantage = !!bhFlag(actor, "brandVoracious");
    const rolls = await actor.rollSavingThrow({ ability: "wis", target: 8, advantage }, { configure: false });
    failed = (rolls?.[0]?.total ?? 0) < 8;
  }
  const reason = concentrating ? " (automatically fails while concentrating)" : "";
  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    content: failed
      ? `<p><strong>Bloodlust${reason}:</strong> ${actor.name} must move toward the nearest creature and use the Attack action against it.</p>`
      : `<p><strong>Bloodlust:</strong> ${actor.name} keeps control.</p>`
  });
}

/* -------------------------------------------- */
/*  Midi-QOL workflow handling                  */
/* -------------------------------------------- */

Hooks.on("midi-qol.RollComplete", async (workflow) => {
  try {
    await handleBrandRetaliation(workflow);
    if ( isBH(workflow.actor) ) await handleBloodHunterAttack(workflow);
  } catch(err) {
    console.error(`${MODULE_ID} | RollComplete handler failed`, err);
  }
});

async function handleBloodHunterAttack(workflow) {
  const actor = workflow.actor;
  const rite = riteOn(workflow.item);
  const target = firstToken(workflow.hitTargets);
  if ( !rite || !target ) return;

  if ( workflow.isCritical && hasFeature(actor, "sanguine-mastery") ) {
    const maledict = actor.items.find(i => i.system.identifier === "blood-maledict");
    if ( maledict?.system.uses?.spent > 0 ) {
      await maledict.update({ "system.uses.spent": maledict.system.uses.spent - 1 });
      ui.notifications.info(`${actor.name} regains a use of Blood Maledict (Sanguine Mastery).`);
    }
  }

  const brand = actor.items.find(i => i.system.identifier === "brand-of-castigation");
  const brandAvailable = brand && (brand.system.uses?.value ?? 0) > 0;
  const alreadyBranded = target.actor?.effects.some(e => (e.flags?.[MODULE_ID]?.type === "brand")
    && (e.flags?.[MODULE_ID]?.brandedBy === actor.uuid));
  if ( brandAvailable && !alreadyBranded && (workflow.damageTotal ?? 0) > 0 ) {
    const ok = await confirm("Brand of Castigation", `<p>Brand <strong>${target.name}</strong>?</p>`);
    if ( ok ) {
      await brand.update({ "system.uses.spent": brand.system.uses.spent + 1 });
      await BloodHunter.applyBrand(actor, target);
    }
  }
}

async function handleBrandRetaliation(workflow) {
  const attacker = workflow.actor;
  if ( !attacker || !((workflow.damageTotal ?? 0) > 0) || !workflow.hitTargets?.size ) return;
  const brands = attacker.effects.filter(e => e.flags?.[MODULE_ID]?.type === "brand" && e.flags?.[MODULE_ID]?.brandedBy);
  if ( !brands.length ) return;
  const attackerToken = workflow.token ?? tokenFor(attacker);

  for ( const brand of brands ) {
    const hunter = fromUuidSync(brand.flags[MODULE_ID].brandedBy);
    const hunterToken = tokenFor(hunter);
    if ( !hunter || !hunterToken ) continue;
    const triggered = [...workflow.hitTargets].some(t => (t.actor === hunter) || (distanceBetween(t, hunterToken) <= 5));
    if ( !triggered ) continue;

    const mult = Number(hunter.system.scale?.[BH_CLASS]?.["brand-mult"]?.value ?? 1) || 1;
    const amount = Math.max(1, hemocraft(hunter).mod) * mult;
    const roll = await new Roll(`${amount}[psychic]`).evaluate();
    new MidiQOL.DamageOnlyWorkflow(hunter, hunterToken, amount, "psychic", [attackerToken], roll, {
      flavor: "Brand of Castigation", itemCardId: "new"
    });
  }
}

/* -------------------------------------------- */
/*  Public API                                  */
/* -------------------------------------------- */

const BloodHunter = {
  clearRites,
  syncActor,
  configureHybridForms,

  async applyBrand(hunter, targetToken) {
    const targetActor = targetToken.actor;
    const brandItem = hunter.items.find(i => i.system.identifier === "brand-of-castigation");
    const source = brandItem?.effects.find(e => e.flags?.[MODULE_ID]?.type === "brand");
    if ( !targetActor || !source ) return;

    const previous = [];
    for ( const token of canvas.tokens.placeables ) {
      for ( const effect of token.actor?.effects ?? [] ) {
        if ( (effect.flags?.[MODULE_ID]?.type === "brand") && (effect.flags?.[MODULE_ID]?.brandedBy === hunter.uuid) ) {
          previous.push(effect.uuid);
        }
      }
    }
    await gmDeleteEffects(previous);

    const data = source.toObject();
    delete data._id;
    data.transfer = false;
    data.origin = brandItem.uuid;
    data.changes = data.changes.map(c => ({ ...c, value: String(c.value).replace("@actorUuid", hunter.uuid) }));
    foundry.utils.setProperty(data, `flags.${MODULE_ID}.brandedBy`, hunter.uuid);
    await gmCreateEffects(targetActor, [data]);
  },

  /** Midi-QOL DamageBonusMacro entry point. */
  async damageBonus({ actor, item, workflow }) {
    if ( !isBH(actor) || !workflow ) return [];
    const bonuses = [];
    const targetActor = firstToken(workflow.hitTargets)?.actor;
    const { die } = hemocraft(actor);
    const rite = riteOn(item);

    if ( rite ) {
      const type = rite.flags[MODULE_ID].damageType;
      const add = flavor => bonuses.push({ damageRoll: die, damageType: type, flavor });
      if ( (rite.flags[MODULE_ID].rite === "dawn") && (targetActor?.system.details?.type?.value === "undead") ) {
        add("Rite of the Dawn (undead)");
      }
      if ( bhFlag(actor, "sundering") ) add("Brand of Sundering");
      const marked = targetActor?.effects.some(e => e.origin?.startsWith(actor.uuid)
        && e.changes.some(c => c.key === `flags.${MODULE_ID}.marked`));
      if ( marked ) add("Blood Curse of the Marked");
    }

    if ( targetActor && hasFeature(actor, "patron-hexblade") ) {
      const curse = targetActor.effects.find(e => e.origin?.startsWith(actor.uuid)
        && fromUuidSync(e.origin)?.system?.identifier?.startsWith("curse-")
        && !e.flags?.[MODULE_ID]?.hexUsed);
      if ( curse ) {
        bonuses.push({ damageRoll: String(actor.system.attributes.prof ?? 2), flavor: "Hexblade (cursed target)" });
        await MidiQOL?.socket?.().executeAsGM("updateEffects", {
          actorUuid: targetActor.uuid, updates: [{ _id: curse.id, [`flags.${MODULE_ID}.hexUsed`]: true }]
        });
      }
    }

    if ( isHybrid(actor) && (workflow.activity?.actionType === "mwak") ) {
      bonuses.push({ damageRoll: String(lycanData(actor).feralMight), flavor: "Feral Might" });
    }

    const mode = workflow.attackMode ?? workflow.attackRoll?.options?.attackMode ?? "";
    if ( (item?.type === "weapon") && bhFlag(actor, "dueling") && (workflow.activity?.actionType === "mwak")
      && (mode !== "twoHanded") ) {
      const otherWeapons = actor.items.filter(i => (i.type === "weapon") && (i.id !== item.id) && i.system.equipped
        && (i.system.type?.value !== "natural"));
      if ( !otherWeapons.length ) bonuses.push({ damageRoll: "2", flavor: "Dueling" });
    }

    if ( (item?.type === "weapon") && bhFlag(actor, "twoWeaponFighting") && mode.endsWith("offhand") ) {
      const ability = item.system.abilityMod ?? "str";
      const mod = actor.system.abilities?.[ability]?.mod ?? 0;
      if ( mod > 0 ) bonuses.push({ damageRoll: String(mod), flavor: "Two-Weapon Fighting" });
    }

    return bonuses;
  }
};

/* -------------------------------------------- */
/*  Settings                                    */
/* -------------------------------------------- */

function registerSettings() {
  const refreshActors = () => {
    for ( const actor of game.actors ?? [] ) {
      if ( !isBH(actor) ) continue;
      actor.reset();
      actor.render(false);
    }
  };

  game.settings.register(MODULE_ID, "stalkerSpeedMode", {
    name: "Stalker's Prowess speed",
    hint: "When the Lycan's +10 ft speed from Stalker's Prowess applies. The rules give it at all times from 7th level.",
    scope: "world",
    config: true,
    type: String,
    choices: {
      always: "Always (rules as written)",
      hybrid: "Only while in hybrid form"
    },
    default: "always",
    onChange: refreshActors
  });

  game.settings.register(MODULE_ID, "autoSyncFeatures", {
    name: "Update Blood Hunter features automatically",
    hint: "When the module is updated, the GM's client refreshes the Blood Hunter features already on characters "
      + "(activities, effects and descriptions) from the compendiums. Uses spent and enabled/disabled toggles are kept.",
    scope: "world",
    config: true,
    type: Boolean,
    default: true
  });

  game.settings.register(MODULE_ID, "syncedVersion", {
    scope: "world",
    config: false,
    type: String,
    default: ""
  });
}

function setting(key, fallback) {
  try {
    return game.settings.get(MODULE_ID, key);
  } catch(err) {
    return fallback;
  }
}

/* -------------------------------------------- */
/*  Lycan helpers                               */
/* -------------------------------------------- */

const HYBRID_FLAG_KEY = `flags.${MODULE_ID}.lycanHybrid`;

function isHybridEffect(effect) {
  return effect?.changes?.some(c => c.key === HYBRID_FLAG_KEY) ?? false;
}

function isHybrid(actor) {
  if ( !actor ) return false;
  if ( actor.flags?.[MODULE_ID]?.lycanHybrid ) return true;
  return actor.effects?.some(e => !e.disabled && isHybridEffect(e)) ?? false;
}

function wearingHeavyArmor(actor) {
  return actor?.items?.some(i => (i.type === "equipment") && i.system?.equipped
    && (i.system?.type?.value === "heavy")) ?? false;
}

/** Numbers used by the Lycan's effects and attacks. Exposed in roll data as @lycan. */
function lycanData(actor) {
  const level = bhLevel(actor);
  const hybrid = isHybrid(actor);
  const hybridOnlySpeed = setting("stalkerSpeedMode", "always") === "hybrid";
  return {
    hybrid: hybrid ? 1 : 0,
    level,
    feralMight: level >= 18 ? 3 : level >= 11 ? 2 : 1,
    predatoryBonus: level >= 18 ? 3 : level >= 11 ? 2 : level >= 7 ? 1 : 0,
    strikeDie: hybrid ? (level >= 11 ? "1d8" : "1d6") : "1",
    resilientHide: wearingHeavyArmor(actor) ? 0 : 1,
    stalkerSpeed: (hybridOnlySpeed && !hybrid) ? 0 : 10
  };
}

/** Evaluate a deterministic formula to a number, or null when it can't be. */
function evalFormula(formula, rollData = {}) {
  if ( (formula === null) || (formula === undefined) || (formula === "") ) return 0;
  if ( typeof formula === "number" ) return formula;
  try {
    const cleaned = String(formula).trim().replace(/^\+\s*/, "");
    if ( !cleaned ) return 0;
    const roll = new Roll(cleaned, rollData);
    if ( !roll.isDeterministic ) return null;
    return roll.evaluateSync().total;
  } catch(err) {
    return null;
  }
}

const signed = n => (n >= 0 ? `+${n}` : `${n}`);

/* -------------------------------------------- */
/*  Hemocraft die penalties                     */
/* -------------------------------------------- */

const HP_TARGET = "attributes.hp.value";
const PENALTY_KEY = `${MODULE_ID}HemocraftPenalty`;

/**
 * Take hit point costs (rites, amplified curses) out of dnd5e's silent consumption and roll them ourselves, so the
 * hemocraft die always rolls publicly in chat.
 */
Hooks.on("dnd5e.preActivityConsumption", (activity, usageConfig) => {
  if ( !isBH(activity?.actor) || (usageConfig.consume === false) ) return;
  const targets = activity.consumption?.targets ?? [];
  const hpIndexes = [];
  targets.forEach((t, i) => {
    if ( (t.type === "attribute") && (t.target === HP_TARGET) ) hpIndexes.push(i);
  });
  if ( !hpIndexes.length ) return;

  if ( (usageConfig.consume === true) || (usageConfig.consume === undefined) ) {
    usageConfig.consume = { action: true, resources: true, spellSlot: true };
  }
  const all = Array.from(targets.keys());
  const res = usageConfig.consume.resources;
  const selected = (res === true) ? all : (Array.isArray(res) ? res : (res ? Array.from(res) : []));
  const penalties = hpIndexes.filter(i => selected.includes(i)).map(i => targets[i].value);
  usageConfig.consume.resources = selected.filter(i => !hpIndexes.includes(i));
  if ( penalties.length ) usageConfig[PENALTY_KEY] = penalties;
});

Hooks.on("dnd5e.postActivityConsumption", (activity, usageConfig) => {
  const penalties = usageConfig[PENALTY_KEY];
  if ( !penalties?.length ) return;
  delete usageConfig[PENALTY_KEY];
  rollHemocraftPenalty(activity, penalties).catch(err => console.error(`${MODULE_ID} | Hemocraft penalty failed`, err));
});

async function rollHemocraftPenalty(activity, formulas) {
  const actor = activity.actor;
  for ( const formula of formulas ) {
    const roll = await new Roll(String(formula), activity.getRollData()).evaluate();
    const before = actor.system.attributes.hp.value;
    const after = Math.max(0, before - roll.total);
    await roll.toMessage({
      speaker: ChatMessage.getSpeaker({ actor }),
      flavor: `<strong>Hemocraft Penalty</strong> (${activity.item.name})<br>${actor.name} loses ${roll.total} hit points `
        + `(${before} → ${after}). This loss can't be reduced.`,
      flags: { [MODULE_ID]: { hemocraftPenalty: true } }
    }, { rollMode: CONST.DICE_ROLL_MODES.PUBLIC });
    await actor.update({ "system.attributes.hp.value": after });
  }
}

/* -------------------------------------------- */
/*  Hybrid transformation                       */
/* -------------------------------------------- */

const hybridSnapshots = new Map();

function snapshot(actor) {
  return {
    ac: actor.system.attributes?.ac?.value,
    speed: actor.system.attributes?.movement?.walk
  };
}

Hooks.on("preCreateActiveEffect", (effect) => {
  if ( (effect.parent instanceof Actor) && isHybridEffect(effect) ) hybridSnapshots.set(effect.parent.uuid, snapshot(effect.parent));
});
Hooks.on("preDeleteActiveEffect", (effect) => {
  if ( (effect.parent instanceof Actor) && isHybridEffect(effect) && !effect.disabled ) {
    hybridSnapshots.set(effect.parent.uuid, snapshot(effect.parent));
  }
});
Hooks.on("preUpdateActiveEffect", (effect, changes) => {
  if ( (effect.parent instanceof Actor) && isHybridEffect(effect) && ("disabled" in changes) ) {
    hybridSnapshots.set(effect.parent.uuid, snapshot(effect.parent));
  }
});

Hooks.on("createActiveEffect", (effect, options, userId) => {
  if ( (userId !== game.user.id) || !(effect.parent instanceof Actor) || !isHybridEffect(effect) || effect.disabled ) return;
  onHybridChange(effect.parent, true).catch(err => console.error(`${MODULE_ID} | Hybrid start failed`, err));
});
Hooks.on("deleteActiveEffect", (effect, options, userId) => {
  if ( (userId !== game.user.id) || !(effect.parent instanceof Actor) || !isHybridEffect(effect) || effect.disabled ) return;
  onHybridChange(effect.parent, false).catch(err => console.error(`${MODULE_ID} | Hybrid end failed`, err));
});
Hooks.on("updateActiveEffect", (effect, changes, options, userId) => {
  if ( (userId !== game.user.id) || !(effect.parent instanceof Actor) || !isHybridEffect(effect) ) return;
  if ( !("disabled" in changes) ) return;
  onHybridChange(effect.parent, !effect.disabled).catch(err => console.error(`${MODULE_ID} | Hybrid toggle failed`, err));
});

async function onHybridChange(actor, transformed) {
  const before = hybridSnapshots.get(actor.uuid) ?? {};
  hybridSnapshots.delete(actor.uuid);
  const swapped = await applyHybridArt(actor, transformed ? "hybrid" : "normal");
  await postHybridSummary(actor, transformed, before, snapshot(actor), swapped);
}

async function postHybridSummary(actor, transformed, before, after, swapped) {
  const ly = lycanData(actor);
  const ac = actor.system.attributes.ac;
  const lines = [];
  const change = (label, a, b, suffix = "") => {
    if ( (a === undefined) || (a === b) ) return `${label} ${b}${suffix}`;
    return `${label} ${a}${suffix} → <strong>${b}${suffix}</strong>`;
  };
  lines.push(change("AC", before.ac, after.ac) + (transformed ? ` (Resilient Hide ${signed(ly.resilientHide)})` : ""));
  lines.push(change("Speed", before.speed, after.speed, " ft")
    + ((transformed && (setting("stalkerSpeedMode", "always") === "hybrid") && hasFeature(actor, "ly-stalkers-prowess"))
      ? " (Stalker's Prowess +10)" : ""));
  if ( transformed ) {
    lines.push(`Feral Might: ${signed(ly.feralMight)} melee damage, advantage on Strength checks and saves`);
    lines.push("Resilient Hide: resistance to bludgeoning, piercing and slashing");
    const strike = `Predatory Strikes: ${ly.strikeDie} slashing/bludgeoning`;
    lines.push(ly.predatoryBonus && hasFeature(actor, "ly-stalkers-prowess")
      ? `${strike}, ${signed(ly.predatoryBonus)} to hit (Improved Predatory Strikes)` : strike);
  }

  const warnings = [];
  if ( transformed && (ac.calc === "flat") ) {
    warnings.push("Your AC is set to <em>Flat</em> on the sheet, which ignores bonuses, so Resilient Hide can't apply. "
      + "Switch the AC calculation to Equipped Armor or Natural Armor.");
  }
  if ( transformed && wearingHeavyArmor(actor) ) warnings.push("You are wearing heavy armor, so Resilient Hide gives no AC.");
  if ( transformed && !actor.items.some(i => i.system.identifier === "ly-predatory-strikes") ) {
    warnings.push("Predatory Strikes isn't on your sheet yet. Ask the GM to click <em>Update Blood Hunter Features</em> "
      + "in your sheet header.");
  }
  if ( !swapped && hasFeature(actor, "ly-hybrid-transformation") && !bhFlag(actor, "forms")?.hybrid ) {
    warnings.push("Set your hybrid and normal art with the <em>Hybrid Forms</em> button in your sheet header to swap "
      + "your portrait and token automatically.");
  }

  const title = transformed ? `${actor.name} transforms into hybrid form` : `${actor.name} reverts to normal form`;
  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    content: `<p><strong>${title}</strong></p><ul>${lines.map(l => `<li>${l}</li>`).join("")}</ul>`
      + warnings.map(w => `<p><em>Note:</em> ${w}</p>`).join("")
  });
}

/* -------------------------------------------- */
/*  Hybrid forms: portrait and token art        */
/* -------------------------------------------- */

async function applyHybridArt(actor, form) {
  const forms = bhFlag(actor, "forms") ?? {};
  const target = forms[form];
  if ( !forms.hybrid?.portrait && !forms.hybrid?.token ) return false;
  if ( !target?.portrait && !target?.token ) return false;
  if ( !actor.isOwner ) return false;

  const tokenSrc = target.token || target.portrait;
  const update = {};
  if ( target.portrait ) update.img = target.portrait;
  if ( tokenSrc ) update["prototypeToken.texture.src"] = tokenSrc;
  await actor.update(update);
  if ( tokenSrc ) {
    for ( const token of actor.getActiveTokens(false, true) ) {
      if ( token.isOwner && (token.texture.src !== tokenSrc) ) await token.update({ "texture.src": tokenSrc });
    }
  }
  return true;
}

async function configureHybridForms(actor) {
  if ( !actor?.isOwner ) return;
  const DialogV2 = foundry.applications.api.DialogV2;
  const forms = foundry.utils.deepClone(bhFlag(actor, "forms") ?? {});
  const currentToken = actor.prototypeToken?.texture?.src ?? "";
  // Nothing configured yet: assume the current art is the hybrid (bear) form.
  if ( !forms.hybrid && !forms.normal ) forms.hybrid = { portrait: actor.img, token: currentToken };
  const esc = v => foundry.utils.escapeHTML?.(v ?? "") ?? (v ?? "");
  const field = (name, label, value) => `
    <div class="form-group">
      <label>${label}</label>
      <div class="form-fields"><file-picker name="${name}" type="image" value="${esc(value)}"></file-picker></div>
    </div>`;
  const content = `
    <p>Pick the art to use in each form. Leave a token blank to use the portrait for the token too.</p>
    <fieldset><legend>Normal form</legend>
      ${field("normal.portrait", "Portrait", forms.normal?.portrait)}
      ${field("normal.token", "Token", forms.normal?.token)}
    </fieldset>
    <fieldset><legend>Hybrid form</legend>
      ${field("hybrid.portrait", "Portrait", forms.hybrid?.portrait)}
      ${field("hybrid.token", "Token", forms.hybrid?.token)}
    </fieldset>`;
  const result = await DialogV2.input({
    window: { title: `Hybrid Forms: ${actor.name}` },
    position: { width: 520 },
    content,
    ok: { label: "Save", icon: "fa-solid fa-floppy-disk" },
    rejectClose: false
  });
  if ( !result ) return;
  const data = foundry.utils.expandObject(result);
  await actor.setFlag(MODULE_ID, "forms", {
    normal: { portrait: data.normal?.portrait ?? "", token: data.normal?.token ?? "" },
    hybrid: { portrait: data.hybrid?.portrait ?? "", token: data.hybrid?.token ?? "" }
  });
  await applyHybridArt(actor, isHybrid(actor) ? "hybrid" : "normal");
  ui.notifications.info(`Saved hybrid form art for ${actor.name}.`);
}

/* -------------------------------------------- */
/*  Sheet header buttons                        */
/* -------------------------------------------- */

Hooks.on("getHeaderControlsActorSheetV2", (app, controls) => {
  const actor = app.document;
  if ( !isBH(actor) ) return;
  if ( actor.isOwner && hasFeature(actor, "ly-hybrid-transformation") ) {
    controls.push({
      action: "bloodHunterHybridForms",
      icon: "fa-solid fa-paw",
      label: "Hybrid Forms",
      onClick: () => configureHybridForms(actor)
    });
  }
  if ( game.user.isGM ) {
    controls.push({
      action: "bloodHunterSync",
      icon: "fa-solid fa-arrows-rotate",
      label: "Update Blood Hunter Features",
      onClick: () => syncActor(actor, { notify: true })
    });
  }
});

/* -------------------------------------------- */
/*  Labeled attack roll bonuses                 */
/* -------------------------------------------- */

function wrapAttackData() {
  const AttackData = globalThis.dnd5e?.dataModels?.activity?.AttackActivityData;
  if ( !AttackData?.prototype?.getAttackData ) return;
  const label = function(result, options) {
    try {
      labelAttackParts(this, result, options ?? {});
    } catch(err) {
      console.warn(`${MODULE_ID} | Could not label attack bonuses`, err);
    }
    return result;
  };
  const target = "dnd5e.dataModels.activity.AttackActivityData.prototype.getAttackData";
  if ( globalThis.libWrapper ) {
    libWrapper.register(MODULE_ID, target, function(wrapped, ...args) {
      return label.call(this, wrapped(...args), args[0]);
    }, "WRAPPER");
  } else {
    const original = AttackData.prototype.getAttackData;
    AttackData.prototype.getAttackData = function(...args) {
      return label.call(this, original.apply(this, args), args[0]);
    };
  }
}

const isPlainNumber = v => (typeof v === "number") || /^\s*[+-]?\s*\d+(\.\d+)?\s*$/.test(String(v ?? ""));
const cleanLabel = text => String(text).replace(/[[\]{}]/g, "").trim();

/**
 * Rewrite "1d20 + @mod + @prof + @actorBonus" as "1d20 + 4[STR] + 3[Proficiency] + 2[Archery]" and add the module's
 * own bonuses as labeled terms.
 */
function labelAttackParts(activity, { parts, data }, { attackMode } = {}) {
  const actor = activity.actor;
  if ( !isBH(actor) || !Array.isArray(parts) || !data ) return;

  const abilityKey = activity.ability ?? activity.attack?.ability;
  const abilityLabel = CONFIG.DND5E.abilities?.[abilityKey]?.abbreviation?.toUpperCase() ?? "Ability";
  const labels = {
    mod: abilityLabel, prof: "Proficiency", bonus: "Attack bonus",
    weaponMagic: "Magic weapon", ammoMagic: "Magic ammunition", toHit: "Attack bonus"
  };

  for ( let i = 0; i < parts.length; i++ ) {
    const match = /^@(\w+)$/.exec(parts[i]);
    if ( !match ) continue;
    const key = match[1];
    if ( key === "actorBonus" ) {
      const split = splitActorAttackBonus(activity, data, attackMode);
      if ( split ) parts.splice(i, 1, ...split);
      continue;
    }
    if ( !(key in labels) ) continue;
    if ( (key === "prof") || isPlainNumber(data[key]) ) parts[i] = `@${key}[${labels[key]}]`;
  }

  // Improved Predatory Strikes
  const unarmed = (activity.attack?.type?.classification === "unarmed")
    || (activity.item?.system?.identifier === "ly-predatory-strikes");
  const ly = data.lycan ?? lycanData(actor);
  if ( unarmed && ly.hybrid && (ly.predatoryBonus > 0) && hasFeature(actor, "ly-stalkers-prowess") ) {
    data.bhPredatory = ly.predatoryBonus;
    parts.push("@bhPredatory[Improved Predatory Strikes]");
  }
}

/** Split the actor's global attack bonus into one labeled term per active effect. */
function splitActorAttackBonus(activity, data, attackMode) {
  const actor = activity.actor;
  const total = evalFormula(data.actorBonus, data);
  if ( total === null ) return null;
  const type = activity.getActionType?.(attackMode) ?? activity.actionType;
  const key = `system.bonuses.${type}.attack`;
  const contributions = [];
  let ok = true;
  for ( const effect of actor.appliedEffects ?? [] ) {
    for ( const c of effect.changes ?? [] ) {
      if ( c.key !== key ) continue;
      const value = evalFormula(c.value, data);
      if ( (c.mode !== CONST.ACTIVE_EFFECT_MODES.ADD) || (value === null) ) ok = false;
      else if ( value ) contributions.push({ label: cleanLabel(effect.name), value });
    }
  }
  const sum = contributions.reduce((acc, c) => acc + c.value, 0);
  if ( !ok || !contributions.length || (sum !== total) ) {
    if ( !total ) return null;
    data.bhActorBonus = total;
    return ["@bhActorBonus[Other bonuses]"];
  }
  return contributions.map((c, i) => {
    data[`bhAttack${i}`] = c.value;
    return `@bhAttack${i}[${c.label}]`;
  });
}

/* -------------------------------------------- */
/*  Dark Augmentation on saving throws          */
/* -------------------------------------------- */

Hooks.on("dnd5e.preRollSavingThrowV2", (config) => {
  try {
    const actor = config.subject;
    const ability = config.ability;
    if ( !isBH(actor) || !["str", "dex", "con"].includes(ability) || !hasFeature(actor, "dark-augmentation") ) return;
    const roll = config.rolls?.[0];
    if ( !roll?.parts ) return;
    roll.data ??= {};
    const amount = Math.max(1, hemocraft(actor).mod);
    const key = `${ability}SaveBonus`;
    const index = roll.parts.indexOf(`@${key}`);
    roll.data.bhDarkAug = amount;
    if ( index < 0 ) {
      // The effect isn't applying (an older copy of the feature); add the bonus here so it is never lost.
      roll.parts.push("@bhDarkAug[Dark Augmentation]");
      return;
    }
    const total = evalFormula(roll.data[key], roll.data);
    if ( total === null ) return;
    const replacement = ["@bhDarkAug[Dark Augmentation]"];
    if ( total !== amount ) {
      roll.data.bhSaveOther = total - amount;
      replacement.push("@bhSaveOther[Save bonus]");
    }
    roll.parts.splice(index, 1, ...replacement);
  } catch(err) {
    console.warn(`${MODULE_ID} | Could not label Dark Augmentation`, err);
  }
});

/* -------------------------------------------- */
/*  Keep characters' features up to date        */
/* -------------------------------------------- */

let compendiumIndex = null;

async function getCompendiumIndex() {
  if ( compendiumIndex ) return compendiumIndex;
  compendiumIndex = new Map();
  for ( const pack of game.packs ) {
    if ( (pack.metadata.packageName !== MODULE_ID) || (pack.documentName !== "Item") ) continue;
    const index = await pack.getIndex({ fields: ["system.identifier", "type"] });
    for ( const entry of index ) {
      const identifier = entry.system?.identifier;
      if ( identifier ) compendiumIndex.set(identifier, { uuid: entry.uuid ?? `Compendium.${pack.collection}.Item.${entry._id}`, type: entry.type });
    }
  }
  return compendiumIndex;
}

const SYNCED_TYPES = new Set(["feat", "weapon"]);
const WEAPON_FIELDS = ["damage", "properties", "type", "range", "proficient"];

/**
 * Refresh the Blood Hunter features already on an actor from the module compendiums, so fixes reach existing
 * characters. Keeps uses spent and whether each effect is enabled.
 */
async function syncActor(actor, { notify = false } = {}) {
  if ( !isBH(actor) || !actor.isOwner ) return { updated: [], added: [] };
  const index = await getCompendiumIndex();
  const updated = [];
  const added = [];

  for ( const item of actor.items ) {
    if ( !SYNCED_TYPES.has(item.type) ) continue;
    const entry = index.get(item.system.identifier);
    if ( !entry || (entry.type !== item.type) ) continue;
    const source = await fromUuid(entry.uuid);
    if ( !source ) continue;
    const src = source.toObject();

    const update = {
      _id: item.id,
      "system.description.value": src.system.description?.value ?? "",
      "system.activities": src.system.activities ?? {}
    };
    for ( const id of Object.keys(item._source.system.activities ?? {}) ) {
      if ( !(id in (src.system.activities ?? {})) ) update[`system.activities.-=${id}`] = null;
    }
    if ( src.system.uses ) {
      update["system.uses.max"] = src.system.uses.max;
      update["system.uses.recovery"] = src.system.uses.recovery;
    }
    if ( item.type === "feat" ) {
      update["system.requirements"] = src.system.requirements;
      update["system.type"] = src.system.type;
    } else {
      for ( const field of WEAPON_FIELDS ) update[`system.${field}`] = src.system[field];
    }
    await item.update(update);

    const effectUpdates = [];
    const effectCreates = [];
    for ( const effect of src.effects ?? [] ) {
      const existing = item.effects.get(effect._id) ?? item.effects.find(e => e.name === effect.name);
      const { _id, disabled, _stats, ...rest } = effect;
      if ( existing ) effectUpdates.push({ ...rest, _id: existing.id });
      else effectCreates.push(effect);
    }
    if ( effectUpdates.length ) await item.updateEmbeddedDocuments("ActiveEffect", effectUpdates);
    if ( effectCreates.length ) await item.createEmbeddedDocuments("ActiveEffect", effectCreates, { keepId: true });
    updated.push(item.name);
  }

  // Features added in later versions of the module
  const missing = [];
  if ( hasFeature(actor, "ly-hybrid-transformation") && !hasFeature(actor, "ly-predatory-strikes") ) {
    missing.push("ly-predatory-strikes");
  }
  for ( const identifier of missing ) {
    const entry = index.get(identifier);
    const source = entry ? await fromUuid(entry.uuid) : null;
    if ( !source ) continue;
    await actor.createEmbeddedDocuments("Item", [game.items.fromCompendium(source)]);
    added.push(source.name);
  }

  if ( notify ) {
    ui.notifications.info(`${actor.name}: updated ${updated.length} Blood Hunter features`
      + (added.length ? `, added ${added.join(", ")}` : "") + ".");
  }
  return { updated, added };
}

Hooks.once("ready", async () => {
  if ( !game.user.isActiveGM || !setting("autoSyncFeatures", true) ) return;
  const version = game.modules.get(MODULE_ID)?.version ?? "";
  if ( setting("syncedVersion", "") === version ) return;
  const report = [];
  for ( const actor of game.actors ) {
    if ( !isBH(actor) ) continue;
    try {
      const { updated, added } = await syncActor(actor);
      report.push(`<li><strong>${actor.name}</strong>: ${updated.length} features refreshed`
        + (added.length ? `, added ${added.join(", ")}` : "") + "</li>");
    } catch(err) {
      console.error(`${MODULE_ID} | Could not update ${actor.name}`, err);
      report.push(`<li><strong>${actor.name}</strong>: update failed (see console)</li>`);
    }
  }
  await game.settings.set(MODULE_ID, "syncedVersion", version);
  if ( report.length ) {
    await ChatMessage.create({
      whisper: ChatMessage.getWhisperRecipients("GM"),
      content: `<p><strong>Blood Hunter ${version}</strong> updated the features on your Blood Hunters:</p><ul>${report.join("")}</ul>`
    });
  }
});

/* -------------------------------------------- */
/*  Unarmed strikes: Strength or Dexterity      */
/* -------------------------------------------- */

function isUnarmedAttack(activity) {
  const item = activity?.item;
  return (activity?.attack?.type?.classification === "unarmed")
    || ["unarmed-strike", "ly-predatory-strikes"].includes(item?.system?.identifier)
    || ((item?.system?.type?.value === "natural") && /unarmed/i.test(item?.name ?? ""));
}

/** Let a Blood Hunter's unarmed strikes use the higher of Strength or Dexterity, like a finesse weapon. */
function wrapUnarmedAbilities() {
  const AttackData = globalThis.dnd5e?.dataModels?.activity?.AttackActivityData;
  if ( !AttackData ) return;
  const widen = function(abilities) {
    if ( !isBH(this.actor) || !isUnarmedAttack(this) || (this.attack?.type?.value !== "melee") ) return abilities;
    const set = new Set(abilities ?? []);
    set.add("str");
    set.add("dex");
    return set;
  };
  const target = "dnd5e.dataModels.activity.AttackActivityData.prototype.availableAbilities";
  if ( globalThis.libWrapper ) {
    libWrapper.register(MODULE_ID, target, function(wrapped, ...args) {
      return widen.call(this, wrapped(...args));
    }, "WRAPPER");
  } else {
    const descriptor = Object.getOwnPropertyDescriptor(AttackData.prototype, "availableAbilities");
    if ( !descriptor?.get ) return;
    Object.defineProperty(AttackData.prototype, "availableAbilities", {
      ...descriptor,
      get() { return widen.call(this, descriptor.get.call(this)); }
    });
  }
}
