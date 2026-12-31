/**
 * How a blood hunter's attack and damage look in chat: one total each, and under it a line for everything that went into it.
 *
 * Midi-QOL gives bonus damage such as Feral Might a block and a total of its own. This only changes what is shown. When
 * something isn't as expected, or this user isn't meant to see it, Midi-QOL's own version stays.
 */
import { bhFlag, isBH, report, riteOn } from "./core.js";

const ORDINARY = ["Proficiency", "Attack bonus", "Magic weapon", "Magic ammunition", "Other bonuses"];
const NOTES = { "Feral Might": "hybrid form" };
const RITE_IN_NAME = /\s*\((Rite of [^)]+)\)/;
/** Beyond this many dice their sum is shown instead. */
const MOST_DICE = 4;

/** Outlines in a 30 by 30 box. */
const SHAPES = {
  4: "M15 3 28 26H2Z", 6: "M4 4H26V26H4Z", 8: "M15 1.5 28 15 15 28.5 2 15Z", 10: "M15 1.5 28 12 28 17 15 28.5 2 17 2 12Z",
  12: "M15 1.5 28 11 23 27H7L2 11Z", 20: "M15 1.5 27 8.2V21.8L15 28.5 3 21.8V8.2Z"
};

/* -------------------------------------------- */
/*  Reading rolls                               */
/* -------------------------------------------- */

const { Die, NumericTerm, OperatorTerm } = foundry.dice.terms;
const purpose = roll => roll.options?.["midi-qol"]?.rollType;
const sum = numbers => numbers.reduce((total, n) => total + n, 0);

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
    if ( die || value ) parts.push({ value, die, number: term instanceof NumericTerm, flavor: term.flavor || "" });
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
    const parts = partsOf(roll);
    if ( !parts ) return null;
    const { type } = roll.options;
    const typeLabel = CONFIG.DND5E.damageTypes[type]?.label ?? "Damage";
    for ( const part of parts ) {
      const row = { ...part, label: part.flavor || typeLabel };
      if ( !own.includes(roll) ) row.ours = true;
      else if ( roll === riteRoll ) Object.assign(row, { label: part.flavor || rite, type });
      else if ( !part.flavor && (roll === own[0]) ) {
        if ( !part.number ) row.label = name;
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

/** An element with a class, text and children. Text is never read as HTML. */
function el(tag, className, ...children) {
  const element = document.createElement(tag);
  if ( className ) element.className = `blood-hunter-${className}`;
  element.append(...children.filter(c => (c !== null) && (c !== undefined) && (c !== "")));
  return element;
}

const signed = n => (n < 0 ? `−${Math.abs(n)}` : `+${n}`);

function drawDie(faces, { result, active }) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 30 30");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", SHAPES[faces] ?? SHAPES[20]);
  svg.append(path);
  const die = el("span", "die", svg, el("span", "", String(result)));
  if ( !active ) die.classList.add("dropped");
  die.dataset.faces = faces;
  return die;
}

/** Color what belongs to a damage type like dnd5e does. The style sheet blends it with the text color. */
function tint(element, type) {
  const { color, isPhysical } = CONFIG.DND5E.damageTypes[type] ?? {};
  if ( !color || isPhysical ) return;
  element.classList.add("tinted");
  element.style.setProperty("--blood-hunter-tint", color.css ?? String(color));
}

function drawRow({ label, value, die, ours, type }) {
  const icon = type || ours ? el("i") : null;
  if ( icon ) icon.className = `fa-solid ${type ? "fa-fire-flame-simple" : "fa-droplet"}`;
  icon?.setAttribute("aria-hidden", "true");
  const results = die?.results ?? [];
  const few = die && (value >= 0) && (results.length <= MOST_DICE);
  const note = NOTES[label] ?? (die && (die.faces !== 20) ? `${results.filter(r => r.active).length}d${die.faces}` : null);
  const amount = few ? el("span", "dice", ...results.map(r => drawDie(die.faces, r)))
    : el("span", "value", die && (value >= 0) ? String(value) : signed(value));
  const row = el("div", "row", icon, el("span", "label", label), note ? el("span", "note", note) : null, el("span", "leader"), amount);
  if ( ours ) row.classList.add("ours");
  if ( type ) tint(row, type);
  return row;
}

function drawSection({ title, total, unit = "", badge = "", rows, types = [], extra = null }) {
  const head = el("button", "head", el("span", "title", title), extra, badge ? el("span", "badge", badge) : null,
    unit ? el("span", "unit", unit) : null, el("span", "total", String(total)));
  head.type = "button";
  head.setAttribute("aria-expanded", "true");
  const body = el("div", "rows", ...rows.map(drawRow));
  if ( types.length > 1 ) body.append(el("div", "types", ...types.map(({ type, total }) => {
    const tile = el("span", "type", el("span", "", CONFIG.DND5E.damageTypes[type]?.label ?? type), el("strong", "", String(total)));
    tint(tile, type);
    return tile;
  })));
  head.addEventListener("click", event => {
    event.stopPropagation();
    body.hidden = !body.hidden;
    head.setAttribute("aria-expanded", String(!body.hidden));
  });
  return el("section", "roll", head, body);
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
    name: item?._source?.name ?? (title.split(":")[0].replace(RITE_IN_NAME, "").trim() || "Weapon"),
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
  if ( !section || !own.length || rolls.some(r => !(r.options.type in CONFIG.DND5E.damageTypes)) ) return;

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
    title: "Damage", total: sum(all.map(r => r.total)), rows, types,
    unit: types.length === 1 ? CONFIG.DND5E.damageTypes[types[0].type].label.toLowerCase() : ""
  });
  section.querySelector(".midi-roll-label")?.remove();
  blocks[0].replaceWith(drawn);
  for ( const block of blocks.slice(1) ) block.remove();
  if ( bonus.length ) bonusSection.remove();
}

// Midi-QOL draws the damage again after Foundry's own hook, so this waits for the system's
Hooks.on("dnd5e.renderChatMessage", (message, html) => {
  try {
    if ( !message.rolls?.length || !html.querySelector(".midi-results") || !isBH(message.getAssociatedActor?.()) ) return;
    redrawDamage(message, html, redrawAttack(message, html));
  } catch(err) {
    report("Drawing an attack in chat failed", err);
  }
});
