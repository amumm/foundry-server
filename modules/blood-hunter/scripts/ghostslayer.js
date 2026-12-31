/**
 * Order of the Ghostslayer: walking through the aether. Rite Revival is in rites.js and Sundering in dice.js.
 */
import {
  MODULE_ID, afterUse, beforeUse, bhFlag, choose, confirm, dealDamage, deleteEffects, escape, feature, guarded, isBH,
  isHelpless, ownEffects, sayLine, tokenFor, tokensOf
} from "./core.js";
import { AETHER_MOVEMENT } from "./data.js";
import { applyEffect } from "./effects.js";

const isAether = effect => (bhFlag(effect, "key") === "aether-walk") && !effect.disabled;

beforeUse(async activity => {
  const actor = activity.actor;
  if ( !isBH(actor) || (activity.item.system.identifier !== "gs-aether-walk") || (activity.name !== "Aether Walk") ) return;
  if ( isHelpless(actor) ) {
    ui.notifications.warn("You can't step into the aether while you're incapacitated.");
    return false;
  }
  if ( ownEffects(actor, "aether-walk").length && (activity.item.system.uses.value > 0)
    && !(await confirm("Aether Walk", "<p>You are already in the aether. Spend another use to start the time over?</p>")) ) return false;
  if ( game.combat?.started && (game.combat.combatant?.actor !== actor) ) {
    return confirm("Aether Walk", "<p>Aether Walk starts at the beginning of your turn, and it isn't your turn. Use it anyway?</p>");
  }
});

afterUse(async ({ actor, activity }) => {
  if ( !isBH(actor) || (activity?.item?.system.identifier !== "gs-aether-walk") ) return;
  if ( activity.name === "Aether Walk" ) {
    await applyEffect(actor, feature(actor, "gs-aether-walk"), "aether-walk", actor);
  }
  else if ( activity.name === "End Aether Walk" ) await deleteEffects(ownEffects(actor, "aether-walk"));
  else if ( activity.name === "Shunted" ) {
    const feet = Number(await choose("Aether Walk: Shunted", "<p>How far were you moved to reach an unoccupied space?</p>",
      [5, 10, 15, 20, 25, 30].map(n => ({ value: String(n), label: `${n} feet` }))));
    const token = tokenFor(actor);
    if ( feet && token ) await dealDamage(actor, token, feet * 2, "force", "Aether Walk: Shunted");
  }
});

/** Move the way the aether allows while the effect is on, and go back to normal afterwards. */
async function setMovement(actor, walking) {
  for ( const token of tokensOf(actor) ) {
    if ( !token.isOwner ) continue;
    if ( walking && (token.movementAction !== AETHER_MOVEMENT) ) {
      await token.update({ movementAction: AETHER_MOVEMENT, [`flags.${MODULE_ID}.movementBefore`]: token.movementAction });
    }
    else if ( !walking && (token.movementAction === AETHER_MOVEMENT) ) {
      const before = token.getFlag(MODULE_ID, "movementBefore");
      await token.update({ movementAction: (before && (before !== AETHER_MOVEMENT)) ? before : null, [`flags.${MODULE_ID}.-=movementBefore`]: null });
    }
  }
}

// A token placed while its ghostslayer is in the aether, or copied from one that was
Hooks.on("createToken", guarded("Aether Walk", async token => {
  if ( game.user.isActiveGM && isBH(token.actor) ) await setMovement(token.actor, ownEffects(token.actor, "aether-walk").length > 0);
}));

Hooks.on("createActiveEffect", guarded("Aether Walk", async (effect, options, userId) => {
  if ( (userId !== game.user.id) || !isAether(effect) || !(effect.parent instanceof Actor) ) return;
  await setMovement(effect.parent, true);
  await sayLine(effect.parent, "Aether Walk", `${escape(effect.parent.name)} steps into the veil and can pass through creatures and
    objects as if they were difficult terrain.`);
}));

Hooks.on("deleteActiveEffect", guarded("Aether Walk ending", async (effect, options, userId) => {
  if ( (userId !== game.user.id) || !isAether(effect) || !(effect.parent instanceof Actor) ) return;
  await setMovement(effect.parent, false);
  await sayLine(effect.parent, "Aether Walk", `${escape(effect.parent.name)} is back in the material world. If they are inside an
    object, use <strong>Shunted</strong> on Aether Walk.`);
}));

