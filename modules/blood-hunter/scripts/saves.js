/**
 * Saves that Midi-QOL doesn't check. They are then rolled with the button on the chat card, and Midi-QOL never hears how they went,
 * so this reads the result from the message of the roll.
 */
import { bhFlag, checksSaves, guarded, isBH, tokenFor } from "./core.js";

const rolled = [];

/**
 * Run on every screen for each save rolled from any card: fn({ card, item, activity, token, total, dc, saved, undo }).
 * A save can be rolled again, and the last one counts. With "undo" the creature failed before and has now made it.
 */
export const onCardSave = fn => rolled.push(fn);

/** The same, but only on the GM's screen and for a blood hunter's own cards. Adds "hunter". */
export const onHandSave = fn => onCardSave(async save => {
  const hunter = save.item?.actor;
  if ( game.user.isActiveGM && isBH(hunter) ) await fn({ ...save, hunter });
});

/** How the saves on each card went so far: by message id, then by actor. Damage can be rolled before or after them. */
const results = new Map();

/** Creatures that have failed the save on a card. */
export const failedOn = card => [...(results.get(card?.id)?.values() ?? [])].filter(r => !r.saved).map(r => r.token);

/** Whether a creature takes no damage from a workflow because it made its save. */
export function avoids(workflow, token) {
  if ( workflow.activity?.damage?.onSave !== "none" ) return false;
  return !!workflow.saves?.has(token) || !!results.get(workflow.chatCard?.id)?.get(token.actor?.uuid)?.saved;
}

Hooks.on("createChatMessage", guarded("A save rolled by hand", async message => {
  if ( checksSaves() || (message.flags.dnd5e?.roll?.type !== "save") || !(message.isContentVisible || game.user.isGM) ) return;
  const card = game.messages.get(message.flags.dnd5e.originatingMessage);
  if ( !card ) return;
  const activity = card.getAssociatedActivity();
  const token = tokenFor(ChatMessage.getSpeakerActor(message.speaker));
  const [{ total, options } = {}] = message.rolls;
  const dc = Number(options?.target ?? activity?.save?.dc?.value);
  if ( !token || !Number.isFinite(total) || !Number.isFinite(dc) ) return;
  const saved = total >= dc;
  const before = results.get(card.id) ?? new Map();
  const undo = saved && (before.get(token.actor.uuid)?.saved === false);
  results.set(card.id, before.set(token.actor.uuid, { token, saved }));
  for ( const fn of rolled ) await fn({ card, activity, item: card.getAssociatedItem(), token, total, dc, saved, undo });
}));

/** The save that a lasting effect allows at the end of each turn. It is rolled from a card of its own, named after the effect. */
export const repeats = (effect, item) => bhFlag(effect, "key")
  && effect.changes.some(c => (c.key === "flags.midi-qol.OverTime") && c.value.split(",").includes(`label=${item.name}`));
