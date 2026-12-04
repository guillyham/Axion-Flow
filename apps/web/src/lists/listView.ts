// The address of an Empresa list keeps its view (`/projetos?filter=open&page=2`), so a reload, a
// shared link or the back button shows the same rows. Only what differs from the defaults is
// written; anything unknown in the address falls back to them. Each list describes its view once
// (its defaults and the values each choice may take) and gets both directions from here.

/** A list's view: text, a page number, and choices among fixed values. */
export type ListView = Record<string, string | number>;

export type ListViewSpec<View extends ListView> = {
  defaults: View;
  /** For each choice, the values it may take; a key left out is free text (or the page). */
  choices: { [Key in keyof View]?: readonly string[] };
};

function valueFrom<View extends ListView>(
  spec: ListViewSpec<View>,
  key: keyof View,
  raw: unknown,
): View[keyof View] {
  const fallback = spec.defaults[key];
  if (typeof fallback === 'number') {
    const page = Number(raw);
    return (Number.isInteger(page) && page > 1 ? page : fallback) as View[keyof View];
  }
  const allowed = spec.choices[key];
  if (allowed) return (allowed.includes(raw as string) ? raw : fallback) as View[keyof View];
  return (typeof raw === 'string' ? raw : fallback) as View[keyof View];
}

/** The view an address asks for. */
export function viewFromSearch<View extends ListView>(
  spec: ListViewSpec<View>,
  search: Record<string, unknown>,
): View {
  const view = { ...spec.defaults };
  for (const key of Object.keys(spec.defaults) as (keyof View)[]) {
    view[key] = valueFrom(spec, key, search[key as string]);
  }
  return view;
}

/** The address's search part for a view: only what differs from the defaults. */
export function searchOfView<View extends ListView>(
  spec: ListViewSpec<View>,
  view: View,
): Partial<View> {
  const search: Partial<View> = {};
  for (const key of Object.keys(spec.defaults) as (keyof View)[]) {
    if (view[key] !== spec.defaults[key]) search[key] = view[key];
  }
  return search;
}
