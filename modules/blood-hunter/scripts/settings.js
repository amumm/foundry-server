import { MODULE_ID, isBH } from "./core.js";

export function registerSettings() {
  const refreshActors = () => {
    for ( const actor of game.actors ?? [] ) {
      if ( !isBH(actor) ) continue;
      actor.reset();
      actor.render(false);
    }
  };

  game.settings.register(MODULE_ID, "reactionPrompts", {
    name: "Ask about reaction curses",
    hint: "When a Blood Hunter is asked about curses that are reactions, such as Exposure, Eyeless and Fallen Puppet. "
      + "Curses can always be used from the sheet as well.",
    scope: "world",
    config: true,
    type: String,
    choices: {
      useful: "Only when it could change the outcome",
      always: "Every time an enemy in range attacks",
      off: "Never"
    },
    default: "useful"
  });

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

  for ( const [key, type, initial] of [["syncedVersion", String, ""], ["midiAdvice", Boolean, false]] ) {
    game.settings.register(MODULE_ID, key, { scope: "world", config: false, type, default: initial });
  }
}
