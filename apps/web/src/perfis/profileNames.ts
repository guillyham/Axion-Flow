// The name a new profile starts with ("Novo perfil", "Cópia de Gestor"): profile names are unique
// in the company (the server answers 409 otherwise), so a taken one gets the next free number.

/** `base`, or `base 2`, `base 3`… : the first one no profile has, ignoring case. */
export function freeProfileName(base: string, takenNames: readonly string[]): string {
  const taken = new Set(takenNames.map((name) => name.toLocaleLowerCase('pt-BR')));
  if (!taken.has(base.toLocaleLowerCase('pt-BR'))) return base;
  for (let number = 2; ; number++) {
    const candidate = `${base} ${number}`;
    if (!taken.has(candidate.toLocaleLowerCase('pt-BR'))) return candidate;
  }
}
