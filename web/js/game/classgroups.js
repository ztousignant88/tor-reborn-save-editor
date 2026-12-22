// Special Class Change built-in groups (64+). The mod bundles which character
// sheets use each group; Characters → Class Set can change that per project:
// builtinClassGroupOverrides.sheets = { sheet: group }, where a built-in group
// moves the sheet into it and 0 takes the sheet out of its bundled group (its
// own Class Set, 0–63, then applies). Project groups (256+) still win over both.
export const SHEETS = 'sheets';

/** The built-in group a sheet uses, or null when its own Class Set applies. */
export function builtinClassGroup(groups, overrides, sheet) {
  const chosen = overrides?.[SHEETS]?.[sheet];
  if (chosen !== undefined) return chosen ? groups?.find((g) => g.id === chosen) ?? null : null;
  return groups?.find((g) => g.templates.includes(sheet)) ?? null;
}

/** Sheet -> built-in group for every sheet below `count`, with the project's choices applied. */
export function builtinClassGroupMap(groups, overrides, count) {
  const out = new Map();
  for (const g of groups ?? []) for (const t of g.templates) out.set(t, g);
  const byId = new Map((groups ?? []).map((g) => [g.id, g]));
  for (const [sheet, id] of Object.entries(overrides?.[SHEETS] ?? {})) {
    const target = id ? byId.get(id) : null;
    if (target) out.set(Number(sheet), target);
    else out.delete(Number(sheet));
  }
  for (const sheet of [...out.keys()]) if (sheet >= count) out.delete(sheet);
  return out;
}
