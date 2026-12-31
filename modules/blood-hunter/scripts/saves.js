/**
 * Saves that Midi-QOL doesn't check. They are then rolled with the button on the chat card, and Midi-QOL never hears how they went,
 * so this reads the result from the message of the roll.
 */
import { bhFlag, checksSaves, guarded, isBH, tokenFor } from "./core.js";

const rolled = [];

/** Run on every screen for each save rolled from any card: fn({ card, item, activity, token, total, dc, saved }). */
export const onCardSave = fn => rolled.push(fn);

/**
 * Run on the GM's screen for each save rolled from a card of a blood hunter's: fn({ hunter, item, activity, token, total, dc, saved, undo }).
 * A save can be rolled again, and the last one counts. With "undo" the creature failed the first time and has now made it.
 */
export function onHandSave(fn) {
  /** Creatures that failed, by card and actor. */
  const failures = new Set();
  onCardSave(async save => {
    const hunter = save.item?.actor;
    if ( !game.user.isActiveGM || !isBH(hunter) ) return;
    const key = `${save.card.id}.${save.token.actor.uuid}`;
    const undo = save.saved && failures.delete(key);
    if ( !save.saved ) failures.add(key);
    await fn({ ...save, hunter, undo });
  });
}

Hooks.on("createChatMessage", guarded("A save rolled by hand", async message => {
  if ( checksSaves() || (message.flags.dnd5e?.roll?.type !== "save") || !message.isContentVisible ) return;
  const card = game.messages.get(message.flags.dnd5e.originatingMessage);
  if ( !card ) return;
  const activity = card.getAssociatedActivity();
  const token = tokenFor(ChatMessage.getSpeakerActor(message.speaker));
  const [{ total, options } = {}] = message.rolls;
  const dc = Number(options?.target ?? activity?.save?.dc?.value);
  if ( !token || !Number.isFinite(total) || !Number.isFinite(dc) ) return;
  for ( const fn of rolled ) await fn({ card, activity, item: card.getAssociatedItem(), token, total, dc, saved: total >= dc });
}));

/** The save that a lasting effect allows at the end of each turn. It is rolled from a card of its own, named after the effect. */
export const repeats = (effect, item) => bhFlag(effect, "key")
  && effect.changes.some(c => (c.key === "flags.midi-qol.OverTime") && c.value.split(",").includes(`label=${item.name}`));
