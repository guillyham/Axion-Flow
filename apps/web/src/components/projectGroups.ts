// The Projeto picker's sections: projects under a bold row per client. Without the client, a
// company's several "Customização" projects cannot be told apart. "Geral" comes first and takes
// the projects whose client the person cannot see (a guest sees no clients), together with the
// "Geral" client an imported history brings for projects that had none.
import type { PickerSection } from './pickerSections.js';

type ClientProject = { id: string; name: string; clientId: string };
type NamedClient = { id: string; name: string };

const byName = new Intl.Collator('pt-BR', { numeric: true, sensitivity: 'base' });

const sortedByName = <Item extends { name: string }>(items: Item[]) =>
  items.sort((a, b) => byName.compare(a.name, b.name));

/** The projects grouped by client name: "Geral" first, then the clients A→Z; projects A→Z. */
export function projectsByClient<Project extends ClientProject>(
  projects: readonly Project[],
  clients: readonly NamedClient[],
  generalHeading: string,
): PickerSection<Project>[] {
  const clientNames = new Map(clients.map((client) => [client.id, client.name]));
  const groups = new Map<string, Project[]>();
  for (const project of projects) {
    const heading = clientNames.get(project.clientId) ?? generalHeading;
    groups.set(heading, [...(groups.get(heading) ?? []), project]);
  }

  const sections = [...groups].map(([heading, options]) => ({
    heading,
    options: sortedByName(options),
  }));
  const general = sections.filter((section) => section.heading === generalHeading);
  const others = sections.filter((section) => section.heading !== generalHeading);
  others.sort((a, b) => byName.compare(a.heading, b.heading));
  return [...general, ...others];
}
