import { describe, expect, it } from 'vitest';
import { projectsByClient } from './projectGroups.js';

const project = (id: string, name: string, clientId: string) => ({ id, name, clientId });
const client = (id: string, name: string) => ({ id, name });

const asText = (sections: ReturnType<typeof projectsByClient>) =>
  sections.map((section) => [section.heading, section.options.map((item) => item.name)]);

describe('projectsByClient', () => {
  it('groups projects under their client, clients A to Z, projects A to Z', () => {
    const projects = [
      project('1', 'LGPD', 'beta'),
      project('2', 'Versão Especial', 'alfa'),
      project('3', 'Customização', 'beta'),
    ];
    const clients = [client('beta', 'Cliente Beta'), client('alfa', 'Cliente Alfa')];
    expect(asText(projectsByClient(projects, clients, 'Geral'))).toEqual([
      ['Cliente Alfa', ['Versão Especial']],
      ['Cliente Beta', ['Customização', 'LGPD']],
    ]);
  });

  it('puts projects whose client is unknown under Geral, first', () => {
    const projects = [project('1', 'Produto', 'gone'), project('2', 'LGPD', 'beta')];
    expect(asText(projectsByClient(projects, [client('beta', 'Cliente Beta')], 'Geral'))).toEqual([
      ['Geral', ['Produto']],
      ['Cliente Beta', ['LGPD']],
    ]);
  });

  it('puts a client called Geral (Runrun.it’s own) in the same first group', () => {
    const projects = [project('1', 'Produto', 'geral'), project('2', 'Callcenter', 'gone')];
    const clients = [client('geral', 'Geral'), client('abc', 'ABC')];
    expect(asText(projectsByClient(projects, clients, 'Geral'))).toEqual([
      ['Geral', ['Callcenter', 'Produto']],
    ]);
  });

  it('tells apart projects with the same name by their client', () => {
    const projects = [project('1', 'Customização', 'a'), project('2', 'Customização', 'b')];
    const clients = [client('a', 'Alfa'), client('b', 'Beta')];
    expect(asText(projectsByClient(projects, clients, 'Geral'))).toEqual([
      ['Alfa', ['Customização']],
      ['Beta', ['Customização']],
    ]);
  });
});
