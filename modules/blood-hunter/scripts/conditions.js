/**
 * What it does to rolls when a blood hunter's curses, brands and rites poison, frighten or stun a creature. The system and Midi-QOL
 * mostly just show these conditions. Another module that also adds the same advantage or disadvantage doesn't change anything.
 * That a stunned creature fails Strength and Dexterity saves is on the effects themselves.
 */
import { bhFlag, ownEffects, report, sees, setRollMode, tokenFor } from "./core.js";
import { hunterOf } from "./effects.js";

/** This module's effects that give a creature a condition, unless it is immune to it. */
const inflicted = (actor, condition) => (actor?.statuses?.has(condition)
  ? ownEffects(actor, (key, effect) => key && effect.statuses.has(condition)) : []);

/** Fear only gets in the way while the creature can see who it is afraid of. */
function inFear(actor) {
  const token = tokenFor(actor);
  return !!token && inflicted(actor, "frightened").some(effect => {
    const source = tokenFor(hunterOf(effect));
    return !!source && sees(token, source);
  });
}

Hooks.on("midi-qol.preAttackRollConfig", workflow => {
  const { actor, attackRollModifierTracker: modes } = workflow ?? {};
  if ( !modes ) return;
  try {
    if ( inflicted(actor, "poisoned").length ) modes.disadvantage.add("Poisoned");
    if ( inFear(actor) ) modes.disadvantage.add("Frightened");
    const [target] = workflow.targets ?? [];
    if ( inflicted(target?.actor, "stunned").length ) modes.advantage.add("Stunned target");
  } catch(err) {
    report("Could not check conditions for an attack", err);
  }
});

// Skills, tools and initiative are ability checks too. For poisoned creatures the system only does plain checks by itself
Hooks.on("dnd5e.preRollAbilityCheck", config => {
  try {
    const { subject } = config;
    if ( inflicted(subject, "poisoned").length || inFear(subject) ) setRollMode(config, "disadvantage");
  } catch(err) {
    report("Could not check conditions for an ability check", err);
  }
});
