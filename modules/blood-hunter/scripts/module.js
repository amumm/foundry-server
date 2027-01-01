/**
 * Blood Hunter for dnd5e with Midi-QOL. Each file next to this one handles one part of the class; importing them
 * registers their hooks.
 */
import { hasFeature, isBH, wrapUse } from "./core.js";
import { configureSystem, wrapActorData, wrapGetRollData } from "./data.js";
import "./effects.js";
import { damageBonus } from "./dice.js";
import { wrapAttackData, wrapUnarmedAbilities } from "./rolls.js";
import { clearRites } from "./rites.js";
import "./curses.js";
import "./conditions.js";
import { applyBrand } from "./brand.js";
import "./ghostslayer.js";
import { configureHybridForms } from "./lycan.js";
import "./mutant.js";
import "./profane.js";
import "./cards.js";
import { registerSettings } from "./settings.js";
import { syncActor } from "./sync.js";
import { wrapChoices } from "./choices.js";

/** Midi-QOL calls damageBonus by this name from the Hunter's Bane effect. The rest is for macros. */
globalThis.BloodHunter = { applyBrand, clearRites, configureHybridForms, damageBonus, syncActor };

Hooks.once("init", () => {
  configureSystem();
  registerSettings();
  wrapActorData();
  wrapGetRollData();
  wrapAttackData();
  wrapUnarmedAbilities();
  wrapChoices();
});

// Midi-QOL has put its own activities in place by now
Hooks.once("ready", wrapUse);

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
