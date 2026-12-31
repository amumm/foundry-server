/**
 * Order of the Lycan: hybrid form, its art, Lycan Regeneration and Bloodlust.
 */
import {
  MODULE_ID, afterUse, beforeUse, belowHalf, bhFlag, bhLevel, confirm, deleteEffects, distanceBetween, escape, feature, guarded, hasFeature,
  heal, isBH, isDown, list, nameOf, report, say, sayLine, sceneTokens, setting, targets, tokenFor, tokensOf, wearingHeavyArmor
} from "./core.js";
import { isHybrid, isHybridEffect, lycanData } from "./data.js";
import { applyEffect, onTurnStart } from "./effects.js";

const signed = n => (n >= 0 ? `+${n}` : `${n}`);
const HYBRID = "ly-hybrid-transformation";
const STRIKES = "ly-predatory-strikes";

/* -------------------------------------------- */
/*  Transforming and reverting                  */
/* -------------------------------------------- */

const hybridEffects = actor => actor.effects.filter(isHybridEffect);

/** Reverting is free, and there is no limit from 18th level. Settled before the usage window, so it doesn't ask for a use. */
Hooks.on("dnd5e.preUseActivity", (activity, usageConfig) => {
  if ( !isBH(activity?.actor) || (activity.item.system.identifier !== HYBRID) || (usageConfig.consume === false) ) return;
  if ( !isHybrid(activity.actor) && (bhLevel(activity.actor) < 18) ) return;
  usageConfig.consume = { action: false, resources: [], spellSlot: false };
  usageConfig.hasConsumption = false;
});

afterUse(async ({ actor, activity }) => {
  if ( !isBH(actor) || (activity?.item?.system.identifier !== HYBRID) ) return;
  if ( isHybrid(actor) ) return deleteEffects(hybridEffects(actor));
  await applyEffect(actor, feature(actor, HYBRID), "hybrid", actor, {
    // No time limit from 18th level
    ...(bhLevel(actor) >= 18 ? { duration: { seconds: null } } : {})
  });
});

beforeUse(async activity => {
  if ( !isBH(activity.actor) || (activity.item.system.identifier !== STRIKES) || (activity.name !== "Bonus Strike") ) return;
  if ( isHybrid(activity.actor) ) return;
  return confirm("Predatory Strikes", "<p>The bonus strike needs your hybrid form. Strike anyway?</p>", { yes: "Strike", no: "Cancel" });
});

/** How much of a damage type gets through to a creature: 0 when immune, half when resistant, double when vulnerable. */
function getsThrough(actor, type, properties) {
  const traits = actor?.system.traits ?? {};
  const has = trait => !!traits[trait]?.value.has(type)
    && !(["di", "dr"].includes(trait) && [...(traits[trait].bypasses ?? [])].some(p => properties?.has(p)));
  return has("di") ? 0 : (has("dr") ? 0.5 : 1) * (has("dv") ? 2 : 1);
}

/** Claws slash, or batter when that hurts more. Out of hybrid form it is a plain punch. Picked here so there's no window. */
Hooks.on("dnd5e.preRollDamageV2", config => {
  const { actor, item } = config.subject ?? {};
  const [strike] = config.rolls ?? [];
  if ( !strike || !isBH(actor) || (item?.system.identifier !== STRIKES) ) return;
  const { hitTargets, targets: aimed } = config.workflow ?? {};
  const victims = [...((hitTargets?.size ? hitTargets : aimed) ?? targets())].map(t => t.actor);
  const through = type => victims.reduce((sum, a) => sum + getsThrough(a, type, item.system.properties), 0);
  const type = !isHybrid(actor) || (through("bludgeoning") > through("slashing")) ? "bludgeoning" : "slashing";
  strike.options = { ...(strike.options ?? {}), type, types: [type] };
});

const revertIfDown = async actor => {
  const down = isDown(actor);
  if ( down ) await deleteEffects(hybridEffects(actor));
};

Hooks.on("updateActor", guarded("Reverting at 0 hit points", async (actor, changes, options, userId) => {
  if ( (userId !== game.user.id) || (foundry.utils.getProperty(changes, "system.attributes.hp.value") !== 0) ) return;
  await revertIfDown(actor);
}));

// Put to sleep or marked as dead while hit points are left
Hooks.on("createActiveEffect", guarded("Reverting when unconscious", async (effect, options, userId) => {
  if ( (userId !== game.user.id) || !(effect.parent instanceof Actor) || !["unconscious", "dead"].some(s => effect.statuses.has(s)) ) return;
  await revertIfDown(effect.parent);
}));

/** A rite on the lycan's unarmed strikes only works in hybrid form, so it waits while they are reverted. */
async function setStrikeRite(actor, transformed) {
  const rites = feature(actor, STRIKES)?.effects.filter(e => bhFlag(e, "rite") && (e.disabled === transformed)) ?? [];
  for ( const rite of rites ) await rite.update({ disabled: !transformed });
}

/* -------------------------------------------- */
/*  What changes with the form                  */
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
  onHybridChange(effect.parent, true).catch(err => report("Hybrid start failed", err));
});
Hooks.on("deleteActiveEffect", (effect, options, userId) => {
  if ( (userId !== game.user.id) || !(effect.parent instanceof Actor) || !isHybridEffect(effect) || effect.disabled ) return;
  onHybridChange(effect.parent, false).catch(err => report("Hybrid end failed", err));
});
Hooks.on("updateActiveEffect", (effect, changes, options, userId) => {
  if ( (userId !== game.user.id) || !(effect.parent instanceof Actor) || !isHybridEffect(effect) ) return;
  if ( !("disabled" in changes) ) return;
  onHybridChange(effect.parent, !effect.disabled).catch(err => report("Hybrid toggle failed", err));
});

async function onHybridChange(actor, transformed) {
  const before = hybridSnapshots.get(actor.uuid) ?? {};
  hybridSnapshots.delete(actor.uuid);
  await setStrikeRite(actor, transformed).catch(err => report("Pausing a rite on unarmed strikes failed", err));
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
    lines.push("Resilient Hide: resistance to bludgeoning, piercing and slashing that isn't magical or silvered");
    const strike = `Predatory Strikes: ${ly.strikeDie} slashing or bludgeoning`;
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
    warnings.push("Predatory Strikes isn't on your sheet yet. Ask the GM to pick <em>Update Blood Hunter Features</em> "
      + "in the \u22ee menu at the top of your sheet.");
  }
  if ( !swapped && hasFeature(actor, "ly-hybrid-transformation") && !bhFlag(actor, "forms")?.hybrid ) {
    warnings.push("Set your hybrid and normal art with <em>Hybrid Forms</em> in the \u22ee menu at the top of your sheet to swap "
      + "your portrait and token automatically.");
  }

  const title = transformed ? `${escape(actor.name)} transforms into hybrid form` : `${escape(actor.name)} reverts to normal form`;
  await say(actor, `<p><strong>${title}</strong></p>${list(lines)}${warnings.map(w => `<p><em>Note:</em> ${w}</p>`).join("")}`);
}

/* -------------------------------------------- */
/*  Portrait and token art                      */
/* -------------------------------------------- */

/** Changes of art run one after the other, so transforming and reverting in quick succession ends on the right one. */
let swaps = Promise.resolve();
function applyHybridArt(actor, form) {
  const swap = swaps.then(() => swapArt(actor, form));
  swaps = swap.catch(() => null);
  return swap;
}

const isPicked = art => !!(art?.portrait || art?.token);

/** While they are transformed, "before" holds what they looked like, to go back to if no normal art was picked. */
async function swapArt(actor, form) {
  const { hybrid, normal, before } = bhFlag(actor, "forms") ?? {};
  if ( !actor.isOwner || (!isPicked(hybrid) && !before) ) return false;
  const target = form === "hybrid" ? hybrid : isPicked(normal) ? normal : before;
  if ( !isPicked(target) ) return false;

  const tokenSrc = target.token || target.portrait;
  const update = {};
  if ( (form === "hybrid") && !before ) {
    const token = tokensOf(actor)[0]?._source.texture.src ?? actor.prototypeToken.texture.src;
    update[`flags.${MODULE_ID}.forms.before`] = { portrait: actor.img, token };
  }
  else if ( (form === "normal") && before ) update[`flags.${MODULE_ID}.forms.-=before`] = null;
  if ( target.portrait ) update.img = target.portrait;
  if ( tokenSrc ) update["prototypeToken.texture.src"] = tokenSrc;
  await actor.update(update);
  if ( tokenSrc ) {
    for ( const token of tokensOf(actor) ) {
      if ( token.isOwner && (token._source.texture.src !== tokenSrc) ) await token.update({ "texture.src": tokenSrc });
    }
  }
  return true;
}

export async function configureHybridForms(actor) {
  if ( !actor?.isOwner ) return;
  const DialogV2 = foundry.applications.api.DialogV2;
  const forms = foundry.utils.deepClone(bhFlag(actor, "forms") ?? {});
  const currentToken = actor.prototypeToken?.texture?.src ?? "";
  // Nothing configured yet: assume the current art is the hybrid (bear) form.
  if ( !forms.hybrid && !forms.normal ) forms.hybrid = { portrait: actor.img, token: currentToken };
  const field = (name, label, value) => `
    <div class="form-group">
      <label>${label}</label>
      <div class="form-fields"><file-picker name="${name}" type="image" value="${escape(value)}"></file-picker></div>
    </div>`;
  const content = `
    <p>Pick the art to use in each form. Leave a token blank to use the portrait for the token too. With no
    normal art, reverting brings back what you had before.</p>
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
/*  Start of the turn                           */
/* -------------------------------------------- */

onTurnStart(async actor => {
  if ( !isBH(actor) || !isHybrid(actor) ) return;
  if ( bhFlag(actor, "lycanRegen") && belowHalf(actor) ) {
    await heal(actor, Math.max(1, 1 + (actor.system.abilities.con?.mod ?? 0)), "Lycan Regeneration");
  }
  if ( belowHalf(actor) ) await rollBloodlust(actor);
});

const isRaging = actor => actor.statuses.has("raging") || actor.effects.some(e => !e.disabled && /^rag(e|ing)$/i.test(e.name));

async function rollBloodlust(actor) {
  const cause = actor.statuses.has("concentrating") ? "concentrating" : isRaging(actor) ? "raging" : null;
  let failed = !!cause;
  if ( !cause ) {
    const roll = bhFlag(actor, "brandVoracious") ? { bloodHunterMode: "advantage" } : {};
    const rolls = await actor.rollSavingThrow({ ability: "wis", target: 8, ...roll }, { configure: false });
    failed = (rolls?.[0]?.total ?? 0) < 8;
  }
  if ( !failed ) return sayLine(actor, "Bloodlust", `${escape(actor.name)} keeps control.`);

  const token = tokenFor(actor);
  const others = sceneTokens().filter(t => (t !== token) && !t.document.hidden && !t.actor.statuses.has("dead")
    && (t.actor.system.attributes?.hp?.value > 0));
  const nearest = Math.min(...others.map(t => distanceBetween(token, t)));
  const closest = others.filter(t => distanceBetween(token, t) === nearest);
  const pick = closest[Math.floor(Math.random() * closest.length)];
  const who = !token || !pick ? "the nearest creature" : `the nearest creature, <strong>${escape(nameOf(pick))}</strong>${
    closest.length > 1 ? ` (picked at random from ${closest.length} that are equally near)` : ""}`;
  await sayLine(actor, `Bloodlust${cause ? ` (automatic failure while ${cause})` : ""}`,
    `${escape(actor.name)} must move toward ${who}, and use the Attack action against it.`);
}
