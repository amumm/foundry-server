/**
 * Configuration the system needs before it builds its data, and the numbers blood hunter formulas refer to.
 */
import { BH_CLASS, MODULE_ID, bhFlag, bhLevel, isBH, setting, wearingHeavyArmor } from "./core.js";

/** The movement type a ghostslayer's token uses while in the aether: walls and creatures are only difficult terrain. */
export const AETHER_MOVEMENT = "bloodHunterAether";

/** Does a step between two grid spaces cross a wall? */
function crossesWall(from, to) {
  if ( !canvas.ready ) return false;
  return CONFIG.Canvas.polygonBackends.move.testCollision(canvas.grid.getCenterPoint(from), canvas.grid.getCenterPoint(to),
    { type: "move", mode: "any" });
}

export function configureSystem() {
  const subtypes = CONFIG.DND5E.featureTypes.class.subtypes;
  subtypes.bloodCurse = "Blood Curse";
  subtypes.crimsonRite = "Crimson Rite";
  subtypes.mutagen = "Mutagen";
  subtypes.orderFeature = "Blood Hunter Order Feature";

  // Must be registered before dnd5e builds its spellcasting models during i18nInit
  const pact = CONFIG.DND5E.spellcasting?.pact;
  if ( pact?.progression ) pact.progression.profaneSoul = { label: "Profane Soul", divisor: 1 };

  const actions = CONFIG.Token.movement?.actions;
  if ( actions ) actions[AETHER_MOVEMENT] = {
    ...actions.walk,
    label: "Aether Walk",
    icon: "fa-solid fa-ghost",
    order: 20,
    walls: null,
    canSelect: token => !!bhFlag(token?.actor, "aetherWalk"),
    getCostFunction: () => (cost, from, to, distance, segment) =>
      (!segment.terrain?.difficultTerrain && crossesWall(from, to)) ? cost + distance : cost
  };
}

/** The system stops a token at a hostile creature. In the aether it walks on, and the system counts the space as difficult. */
Hooks.on("dnd5e.determineOccupiedGridSpaceBlocking", (space, token, options, found) => {
  if ( bhFlag(token.actor, "aetherWalk") ) found.clear?.();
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

/** The warlock level with the same number and level of pact slots as a Profane Soul of this level. */
function profaneSoulPactLevel(level, hasWarlock) {
  if ( hasWarlock ) return Math.floor(level / 3);
  if ( level >= 19 ) return 7;
  if ( level >= 13 ) return 5;
  if ( level >= 7 ) return 3;
  if ( level >= 6 ) return 2;
  if ( level >= 3 ) return 1;
  return 0;
}

/* -------------------------------------------- */
/*  Roll data                                   */
/* -------------------------------------------- */

const HYBRID_FLAG = `flags.${MODULE_ID}.lycanHybrid`;
export const isHybridEffect = effect => effect?.changes?.some(c => c.key === HYBRID_FLAG) ?? false;

export function isHybrid(actor) {
  if ( !actor ) return false;
  return !!bhFlag(actor, "lycanHybrid") || (actor.effects?.some(e => !e.disabled && isHybridEffect(e)) ?? false);
}

const byLevel = (level, steps) => steps.reduce((value, [from, v]) => (level >= from ? v : value), 0);

/** Numbers used by the Lycan's effects and attacks. Exposed in roll data as @lycan. */
export function lycanData(actor) {
  const level = bhLevel(actor);
  const hybrid = isHybrid(actor);
  const hybridOnlySpeed = setting("stalkerSpeedMode", "always") === "hybrid";
  return {
    hybrid: hybrid ? 1 : 0,
    level,
    feralMight: byLevel(level, [[1, 1], [11, 2], [18, 3]]),
    predatoryBonus: byLevel(level, [[7, 1], [11, 2], [18, 3]]),
    strikeDie: hybrid ? (level >= 11 ? "1d8" : "1d6") : "1",
    resilientHide: wearingHeavyArmor(actor) ? 0 : 1,
    stalkerSpeed: (hybridOnlySpeed && !hybrid) ? 0 : 10,
    // No limit from 18th level, which dnd5e shows as no uses at all
    transformations: byLevel(level, [[1, 1], [11, 2], [18, 0]])
  };
}

/** Numbers used by mutagens. Exposed in roll data as @mutant. */
function mutantData(actor) {
  const level = bhLevel(actor);
  return {
    vials: byLevel(level, [[1, 1], [7, 2], [15, 3]]),
    boost: byLevel(level, [[1, 3], [11, 4], [18, 5]]),
    speed: byLevel(level, [[1, 10], [15, 15]])
  };
}

function hemocraftData(actor) {
  const ability = bhFlag(actor, "hemocraftAbility") === "wis" ? "wis" : "int";
  const abilityData = actor.system.abilities?.[ability];
  // Prefer prepared mod; fall back to score so early prepareDerivedData (before
  // prepareAbilities) still resolves Dark Augmentation and similar formulas.
  const mod = Number.isFinite(abilityData?.mod)
    ? abilityData.mod
    : Math.floor(((abilityData?.value ?? 10) - 10) / 2);
  const prof = actor.system.attributes?.prof ?? 0;
  const die = actor.system.scale?.[BH_CLASS]?.["hemocraft-die"];
  return {
    ability,
    mod,
    dc: 8 + prof + mod,
    die: die?.formula ?? "1d4",
    faces: die?.faces ?? 4,
    rounds: Math.max(1, mod),
    maledictBonus: Number(bhFlag(actor, "maledictBonus") ?? 0) || 0,
    aetherUses: bhLevel(actor) >= 15 ? 2 : 1
  };
}

/* -------------------------------------------- */
/*  Actor data                                  */
/* -------------------------------------------- */

const PHYSICAL = ["bludgeoning", "piercing", "slashing"];

/**
 * Resilient Hide doesn't resist magic or silver, and the system keeps one list of what gets past an actor's resistances. Leave
 * the list alone when something else, such as Rage, already resists those types: the hide has nothing to add then.
 */
function limitHide(actor) {
  const dr = actor.system.traits?.dr;
  if ( !dr?.bypasses?.add || !isBH(actor) || !isHybrid(actor) ) return;
  const others = new Set(actor._source.system.traits?.dr?.value ?? []);
  for ( const effect of actor.appliedEffects ) {
    if ( isHybridEffect(effect) ) continue;
    for ( const { key, value } of effect.changes ) if ( key === "system.traits.dr.value" ) others.add(value);
  }
  if ( PHYSICAL.every(type => others.has(type)) ) return;
  dr.bypasses.add("mgc").add("sil");
}

export function wrapActorData() {
  libWrapper.register(MODULE_ID, "CONFIG.Actor.documentClass.prototype.applyActiveEffects", function(wrapped, ...args) {
    const result = wrapped(...args);
    limitHide(this);
    return result;
  }, "WRAPPER");
  // The Archfey's glow leaves no benefit from half or three-quarters cover
  libWrapper.register(MODULE_ID, "CONFIG.Actor.documentClass.prototype.coverBonus", function(wrapped, ...args) {
    const bonus = wrapped(...args);
    return (bonus && this.effects.some(e => !e.disabled && (bhFlag(e, "key") === "archfey-glow"))) ? 0 : bonus;
  }, "WRAPPER");
}

/* -------------------------------------------- */
/*  Roll data wrapper                           */
/* -------------------------------------------- */

export function wrapGetRollData() {
  const addHemocraft = (actor, data) => {
    if ( !isBH(actor) ) return data;
    data.hemocraft = hemocraftData(actor);
    data.lycan = lycanData(actor);
    data.mutant = mutantData(actor);
    return data;
  };
  libWrapper.register(MODULE_ID, "CONFIG.Actor.documentClass.prototype.getRollData", function(wrapped, ...args) {
    return addHemocraft(this, wrapped(...args));
  }, "WRAPPER");
}
