/**
 * How a blood hunter's cards and rolls look in chat. Attack and damage get one total each, and under it a line for everything
 * that went into it. The style sheet does the rest.
 *
 * Midi-QOL gives bonus damage such as Feral Might a block and a total of its own. This only changes what is shown. When
 * something isn't as expected, or this user isn't meant to see it, Midi-QOL's own version stays.
 */
import { bhFlag, isBH, report, riteOn } from "./core.js";
import { drawRow, el, signed } from "./receipt.js";

const ORDINARY = ["Proficiency", "Attack bonus", "Magic weapon", "Magic ammunition", "Other bonuses"];
const NOTES = { "Feral Might": "hybrid form" };
const RITE_IN_NAME = /\s*\((Rite of [^)]+)\)/;

/* -------------------------------------------- */
/*  Reading rolls                               */
/* -------------------------------------------- */

const { Die, OperatorTerm } = foundry.dice.terms;
const purpose = roll => roll.options?.["midi-qol"]?.rollType;
const sum = numbers => numbers.reduce((total, n) => total + n, 0);
const typeOf = type => CONFIG.DND5E.damageTypes[type] ?? CONFIG.DND5E.healingTypes[type];
const isHealing = type => type in CONFIG.DND5E.healingTypes;

/** The things a roll adds up, or null when it does more than adding and subtracting. */
function partsOf(roll) {
  const parts = [];
  let sign = 1;
  for ( const term of roll.terms ) {
    if ( term instanceof OperatorTerm ) {
      if ( !["+", "-"].includes(term.operator) ) return null;
      if ( term.operator === "-" ) sign *= -1;
      continue;
    }
    const value = sign * term.total;
    if ( !Number.isFinite(value) ) return null;
    const die = term instanceof Die ? term : null;
    if ( die || value ) parts.push({ value, die, number: !die && !term.dice?.length, flavor: term.flavor || "" });
    sign = 1;
  }
  return sum(parts.map(p => p.value)) === roll.total ? parts : null;
}

/** "DEX" in a formula is Dexterity in full. */
function abilityName(flavor) {
  return Object.values(CONFIG.DND5E.abilities).find(a => a.abbreviation?.toUpperCase() === flavor)?.label ?? null;
}

function attackRows(roll) {
  return partsOf(roll)?.map((part, i) => {
    if ( !i && part.die ) return { ...part, label: "d20 roll" };
    const ability = abilityName(part.flavor);
    const ours = !!part.flavor && !ability && !ORDINARY.includes(part.flavor);
    return { ...part, ours, label: ability ?? (part.flavor || "Bonus") };
  }) ?? null;
}

/**
 * What each part of the damage is from. The weapon's own numbers have no label, but the attack roll's do, and the same
 * modifiers come back in the same order.
 */
function damageRows(rolls, { name, rite, item, attack }) {
  const own = rolls.filter(r => purpose(r) !== "bonusDamage");
  const riteRoll = rite && (own.length > 1) ? own.at(-1) : null;
  const known = (attack ?? []).filter(row => row.number && !row.ours && (row.flavor !== "Proficiency"));
  const rows = [];
  for ( const roll of rolls ) {
    // Without dice, a calculation is one number: the feature's own
    const fixed = !roll.dice.length && (roll === own[0]);
    const parts = fixed ? [{ value: roll.total, flavor: "" }] : partsOf(roll);
    if ( !parts ) return null;
    const { type } = roll.options;
    const typeLabel = typeOf(type)?.label ?? "Damage";
    for ( const part of parts ) {
      const row = { ...part, label: part.flavor || typeLabel };
      if ( !own.includes(roll) ) row.ours = true;
      else if ( roll === riteRoll ) Object.assign(row, { label: part.flavor || rite, type });
      else if ( !part.flavor && (roll === own[0]) ) {
        if ( fixed || !part.number ) row.label = name;
        else {
          const index = known.findIndex(k => k.value === part.value);
          const ability = CONFIG.DND5E.abilities[item?.system.abilityMod];
          row.label = index >= 0 ? known.splice(index, 1)[0].label
            : (part.value === item?.actor?.system.abilities?.[item.system.abilityMod]?.mod) ? ability.label : "Modifier";
        }
      }
      rows.push(row);
    }
  }
  return rows;
}

/** Damage by type, in the order it was rolled. */
function byType(rolls) {
  const types = new Map();
  for ( const { options, total } of rolls ) types.set(options.type, (types.get(options.type) ?? 0) + total);
  return [...types].map(([type, total]) => ({ type, total }));
}

/* -------------------------------------------- */
/*  Drawing                                     */
/* -------------------------------------------- */

/** Color what belongs to a damage type like dnd5e does. The style sheet blends it with the text color. */
function tint(element, type) {
  const { color, isPhysical } = typeOf(type) ?? {};
  if ( !color || isPhysical ) return;
  element.classList.add("tinted");
  element.style.setProperty("--blood-hunter-tint", color.css ?? String(color));
}

/** The line for one part of a roll. */
function drawPart({ label, value, die, ours, type }) {
  const rolled = die && (value >= 0);
  const note = NOTES[label] ?? (die && (die.faces !== 20) ? `${die.results.filter(r => r.active).length}d${die.faces}` : "");
  const row = drawRow({ label, note, ours, value: rolled ? value : signed(value), die: rolled ? die : null, symbol: type ? "fa-fire-flame-simple" : "" });
  if ( type ) tint(row, type);
  return row;
}

function drawSection({ title, total, unit = "", badge = "", rows, types = [], extra = null }) {
  const head = el("button", "head", el("span", "title", title), extra, badge ? el("span", "badge", badge) : null,
    unit ? el("span", "unit", unit) : null, el("span", "total", String(total)));
  head.type = "button";
  head.setAttribute("aria-expanded", "true");
  const body = el("div", "rows", ...rows.map(drawPart));
  if ( types.length > 1 ) body.append(el("div", "types", ...types.map(({ type, total }) => {
    const tile = el("span", "type", el("span", "", typeOf(type)?.label ?? type), el("strong", "", String(total)));
    tint(tile, type);
    return tile;
  })));
  head.addEventListener("click", event => {
    event.stopPropagation();
    body.hidden = !body.hidden;
    head.setAttribute("aria-expanded", String(!body.hidden));
  });
  return el("section", "receipt roll", head, body);
}

/* -------------------------------------------- */
/*  Replacing Midi-QOL's version                */
/* -------------------------------------------- */

/** The numbers Midi-QOL shows in some blocks, or null when it keeps any of it from this user. */
function shownTotal(blocks) {
  if ( !blocks.length ) return null;
  let total = 0;
  for ( const block of blocks ) {
    // Without the formula or the dice, the total is all this user should see
    if ( !block.querySelector(".dice-formula") || !block.querySelector(".tooltip-part") ) return null;
    const shown = block.querySelector(".dice-total")?.textContent.trim();
    if ( !/^-?\d+$/.test(shown ?? "") ) return null;
    total += Number(shown);
  }
  return total;
}

/** Where a card's damage and attack come from. The card remembers the names, the item may have changed since. */
function sourceOf(message, html) {
  const item = message.getAssociatedItem?.() ?? null;
  const title = html.querySelector(".card-header .title")?.textContent.trim() ?? "";
  return {
    item,
    // A weapon by its own name, a feature by what it was used for: "Celestial Healing", not the patron it comes from
    name: (item && (item.type !== "weapon")) ? (title.split(": ").at(-1) || item.name)
      : item?._source?.name ?? (title.split(":")[0].replace(RITE_IN_NAME, "").trim() || "Weapon"),
    rite: RITE_IN_NAME.exec(title)?.[1] ?? (bhFlag(riteOn(item), "rite") && RITE_IN_NAME.exec(item.name)?.[1]) ?? null
  };
}

function redrawAttack(message, html) {
  const section = html.querySelector(".midi-qol-attack-roll");
  const blocks = [...section?.querySelectorAll(".midi-attack-roll") ?? []];
  const roll = message.rolls.find(r => r instanceof CONFIG.Dice.D20Roll);
  if ( !roll || (blocks.length !== 1) || (shownTotal(blocks) !== roll.total) ) return null;
  const rows = attackRows(roll);
  if ( !rows ) return null;
  const label = section.querySelector(".midi-roll-label");
  const extra = label?.querySelector(".midi-attribution-info") ?? null;
  const text = label?.textContent.trim() ?? "";
  const { isCritical, isFumble } = message.flags["midi-qol"] ?? {};
  const drawn = drawSection({
    title: !text || (text === game.i18n.localize("DND5E.Attack")) || (text === "Attack") ? "To hit" : text,
    total: roll.total, badge: isCritical ? "Critical" : isFumble ? "Fumble" : "", rows, extra
  });
  label?.remove();
  blocks[0].replaceWith(drawn);
  return rows;
}

function redrawDamage(message, html, attack) {
  const section = html.querySelector(".midi-qol-damage-roll");
  const rolls = message.rolls.filter(r => ["defaultDamage", "bonusDamage"].includes(purpose(r)));
  const own = rolls.filter(r => purpose(r) === "defaultDamage");
  const bonus = rolls.filter(r => purpose(r) === "bonusDamage");
  if ( !section || !own.length || rolls.some(r => !typeOf(r.options.type)) ) return;

  const blocks = [...html.querySelectorAll(".midi-damage-roll")];
  const bonusSection = html.querySelector(".midi-qol-bonus-damage-roll");
  const bonusBlocks = [...bonusSection?.querySelectorAll(".midi-bonus-damage-roll") ?? []];
  if ( shownTotal(blocks) !== sum(own.map(r => r.total)) ) return;
  if ( bonus.length && (shownTotal(bonusBlocks) !== sum(bonus.map(r => r.total))) ) return;

  const all = [...own, ...bonus];
  const rows = damageRows(all, { ...sourceOf(message, html), attack });
  if ( !rows ) return;
  const types = byType(all);
  const drawn = drawSection({
    title: types.every(t => isHealing(t.type)) ? "Healing" : "Damage", total: sum(all.map(r => r.total)), rows, types,
    unit: (types.length > 1) || (types[0].type === "healing") ? "" : typeOf(types[0].type).label.toLowerCase()
  });
  section.querySelector(".midi-roll-label")?.remove();
  blocks[0].replaceWith(drawn);
  for ( const block of blocks.slice(1) ) block.remove();
  if ( bonus.length ) bonusSection.remove();
}

/* -------------------------------------------- */
/*  Everything else                             */
/* -------------------------------------------- */

/** A feature's card says "Self" twice when that is both its range and its target. */
function dropRepeats(pills) {
  const seen = new Set();
  for ( const pill of pills ) {
    const text = pill.textContent.trim();
    if ( seen.has(text) ) pill.remove();
    seen.add(text);
  }
}

// Midi-QOL draws the damage again after Foundry's own hook, so this waits for the system's
Hooks.on("dnd5e.renderChatMessage", (message, html) => {
  try {
    if ( !isBH(message.getAssociatedActor?.()) ) return;
    // Not on the card itself, because Midi-QOL sometimes closes that early and leaves half of it outside
    const content = html.querySelector(".message-content");
    if ( content?.querySelector(".chat-card") ) {
      content.classList.add("blood-hunter-item");
      dropRepeats(content.querySelectorAll(".card-footer > .pill"));
    }
    // Saves, checks and initiative. The module's own rolls are a card already
    else if ( message.rolls?.length && content?.querySelector(":scope > .dice-roll") ) content.classList.add("blood-hunter-plain");
    if ( message.rolls?.length && html.querySelector(".midi-results") ) redrawDamage(message, html, redrawAttack(message, html));
  } catch(err) {
    report("Drawing a card in chat failed", err);
  }
});
