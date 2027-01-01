/**
 * How everything this module shows looks: a heading, and under it one line for each thing that went into it, like a receipt.
 * Attack cards, the module's own messages and its questions are all put together from this.
 *
 * Text is never read as HTML, except in the few places that say they take HTML.
 */

/** Beyond this many dice their sum is shown instead. */
const MOST_DICE = 4;

/** An element with a class, text and children. */
export function el(tag, className, ...children) {
  const element = document.createElement(tag);
  if ( className ) element.className = className.split(" ").map(c => `blood-hunter-${c}`).join(" ");
  element.append(...children.filter(c => (c !== null) && (c !== undefined) && (c !== "")));
  return element;
}

function fromHTML(tag, className, html) {
  const element = el(tag, className);
  element.innerHTML = html;
  return element;
}

export const signed = n => (n < 0 ? `−${Math.abs(n)}` : `+${n}`);

export function icon(name) {
  const element = document.createElement("i");
  element.className = `fa-solid ${name}`;
  element.setAttribute("aria-hidden", "true");
  return element;
}

/** A feature's or creature's picture. Without one that can be shown, a drop of blood. */
export function picture(src) {
  if ( !src || foundry.helpers.media.VideoHelper.hasVideoExtension(src) ) return el("span", "crest", icon("fa-droplet"));
  const image = el("img", "picture");
  image.src = src;
  image.alt = "";
  return image;
}

/** The style sheet draws the outline of the die. */
function drawDie(faces, { result, active }) {
  const die = el("span", active ? "die" : "die dropped", String(result));
  die.dataset.faces = faces;
  return die;
}

/**
 * One line: what it is, and what it is worth.
 * @param {object} line
 * @param {string} line.label
 * @param {string} [line.note]          Smaller, after the label.
 * @param {string|number} [line.value]
 * @param {string|number} [line.was]    What the value was before, if it changed.
 * @param {{faces: number, results: {result: number, active: boolean}[]}} [line.die]  Shown instead of the value.
 * @param {boolean} [line.ours]         Comes from a Blood Hunter feature.
 * @param {string} [line.symbol]        A Font Awesome icon in front of it.
 * @param {string} [line.detail]        A sentence under it.
 */
export function drawRow({ label, note = "", value = "", was = null, die = null, ours = false, symbol = "", detail = "" }) {
  const amount = die && (die.results.length <= MOST_DICE)
    ? el("span", "dice", ...die.results.map(r => drawDie(die.faces, r)))
    : el("span", "value", was === null ? null : el("span", "was", `${was} → `), String(value));
  const name = el("span", "label", symbol || ours ? icon(symbol || "fa-droplet") : null, label);
  const row = el("div", ours ? "row ours" : "row", name,
    note ? el("span", "note", note) : null, el("span", "leader"), amount);
  return detail ? el("div", "entry", row, el("p", "detail", detail)) : row;
}

/**
 * A whole message.
 * @param {object} card
 * @param {string} card.title
 * @param {string} [card.subtitle]
 * @param {string} [card.img]
 * @param {string|number} [card.total]
 * @param {string} [card.text]      HTML, beside the picture.
 * @param {object[]} [card.rows]    See drawRow.
 * @param {string} [card.body]      HTML, below the rows.
 * @param {string[]} [card.notes]   HTML, each on its own line at the end.
 * @returns {string}  Its HTML, to be stored in the message.
 */
export function drawCard({ title, subtitle = "", img = "", total = "", text = "", rows = [], body = "", notes = [] }) {
  const words = el("div", "words", el("strong", "name", title), subtitle ? el("span", "subtitle", subtitle) : null,
    text ? fromHTML("p", "text", text) : null);
  return el("div", "receipt card",
    el("header", "banner", picture(img), words, total === "" ? null : el("strong", "total", String(total))),
    rows.length ? el("div", "rows", ...rows.map(drawRow)) : null,
    body ? fromHTML("div", "body", body) : null,
    ...notes.filter(Boolean).map(note => fromHTML("p", "remark", note))
  ).outerHTML;
}
