/**
 * Choices made while levelling: don't offer something that is already chosen at another level.
 */
import { MODULE_ID, report } from "./core.js";

const OURS = ["blood-hunter", "ghostslayer", "lycan", "mutant", "profane-soul"];

/** What an advancement holds from levels before this one, less what was swapped out. */
function chosenBefore({ added, replaced }, level) {
  const chosen = new Map();
  for ( let l = 0; l < level; l++ ) {
    for ( const [id, uuid] of Object.entries(added?.[l] ?? {}) ) chosen.set(id, uuid);
    if ( replaced?.[l]?.original ) chosen.delete(replaced[l].original);
  }
  return [...chosen.values()];
}

/** What it is about to get back from later levels, when an earlier choice is being changed. */
function chosenAfter(flow) {
  const manager = [...foundry.applications.instances.values()].find(app => app.steps?.some?.(s => s.flow === flow));
  return (manager?.steps ?? []).map(s => s.flow)
    .filter(f => (f !== flow) && (f?.advancement?.id === flow.advancement.id) && (f.level > flow.level))
    .flatMap(f => f.retainedData?.items ?? []).map(i => i.flags?.dnd5e?.sourceId ?? i._stats?.compendiumSource);
}

export function wrapChoices() {
  libWrapper.register(MODULE_ID, "dnd5e.applications.advancement.ItemChoiceFlow.prototype.getContext", async function(wrapped, ...args) {
    const context = await wrapped(...args);
    try {
      if ( !OURS.includes(this.advancement.item.system.identifier) ) return context;
      const taken = new Set([...chosenBefore(this.advancement.value, this.level), ...chosenAfter(this)]);
      context.items = context.items.filter(i => i.checked || !taken.has(i.uuid));
    } catch(err) {
      report("Could not check the choices", err);
    }
    return context;
  }, "WRAPPER");
}
