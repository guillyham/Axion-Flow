// Task chunks keep visible text, bounded overlapping windows and stable content hashes.
import { describe, expect, test } from 'vitest';
import { taskSearchChunks } from './chunking.js';
describe('taskSearchChunks', () => {
  test('empty input is empty and a title or one line becomes one chunk', () => {
    expect(taskSearchChunks('', null)).toEqual([]);
    expect(taskSearchChunks('Login', null).map((c) => c.content)).toEqual(['Login']);
    expect(
      taskSearchChunks('Ação', '<p>Revisão do Pix &amp; SSO</p><script>hidden()</script>')[0]
        ?.content,
    ).toBe('Ação Revisão do Pix & SSO');
  });
  test('long Portuguese descriptions have 220-word windows, 40-word overlap and no missing tail', () => {
    const words = Array.from({ length: 1000 }, (_, i) => `ação${i}`);
    const chunks = taskSearchChunks('', `<p>${words.join(' ')}</p>`);
    expect(chunks).toHaveLength(6);
    expect(chunks[0]?.content.split(' ')).toHaveLength(220);
    for (let index = 1; index < chunks.length; index++) {
      const previous = chunks[index - 1]!.content.split(' '),
        current = chunks[index]!.content.split(' ');
      expect(current.slice(0, 40)).toEqual(previous.slice(-40));
    }
    expect(chunks.at(-1)?.content.endsWith('ação999')).toBe(true);
    expect(chunks.map((c) => c.number)).toEqual([0, 1, 2, 3, 4, 5]);
  });
  test('hashes normalize whitespace and Unicode but change when visible content changes', () => {
    expect(taskSearchChunks('Ação', '<p>Pix</p>')[0]?.contentHash).toBe(
      taskSearchChunks('Ação', '  Pix  ')[0]?.contentHash,
    );
    expect(taskSearchChunks('Ação', 'Pix')[0]?.contentHash).not.toBe(
      taskSearchChunks('Ação', 'boleto')[0]?.contentHash,
    );
    expect(taskSearchChunks('Ação', 'Pix')[0]?.contentHash).toMatch(/^[a-f0-9]{64}$/);
  });
});
