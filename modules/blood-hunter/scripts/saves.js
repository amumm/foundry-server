/**
 * Saves that Midi-QOL doesn't check. They are then rolled with the button on the chat card, and Midi-QOL never hears how they went,
 * so this reads the result from the message of the roll. Everything here runs on the GM's screen.
 */
import { bhFlag, checksSaves, guarded, isBH, tokenFor } from "./core.js";

const rolled = [];

/**
 * Run for each save rolled from a card of a blood hunter's: fn({ hunter, item, activity, token, total, dc, saved, undo }).
 * A save can be rolled again, and the last one counts. With "undo" the creature failed the first time and has now made it.
 */
export const onHandSave = fn => rolled.push(fn);

/** Creatures that failed, by card and actor. */
const failures = new Set();

Hooks.on("createChatMessage", guarded("A save rolled by hand", async message => {
  if ( checksSaves() || !game.user.isActiveGM || (message.flags.dnd5e?.roll?.type !== "save") ) return;
  const card = game.messages.get(message.flags.dnd5e.originatingMessage);
  const item = card?.getAssociatedItem();
  const hunter = item?.actor;
  if ( !isBH(hunter) ) return;
  const activity = card.getAssociatedActivity();
  const actor = ChatMessage.getSpeakerActor(message.speaker);
  const token = tokenFor(actor);
  const [{ total, options } = {}] = message.rolls;
  const dc = Number(options?.target ?? activity?.save?.dc?.value);
  if ( !token || !Number.isFinite(total) || !Number.isFinite(dc) ) return;
  const saved = total >= dc;
  const key = `${card.id}.${actor.uuid}`;
  const undo = saved && failures.delete(key);
  if ( !saved ) failures.add(key);
  for ( const fn of rolled ) await fn({ hunter, item, activity, token, total, dc, saved, undo });
}));

/** The save that a lasting effect allows at the end of each turn. It is rolled from a card of its own, named after the effect. */
export const repeats = (effect, item) => bhFlag(effect, "key")
  && effect.changes.some(c => (c.key === "flags.midi-qol.OverTime") && c.value.split(",").includes(`label=${item.name}`));
