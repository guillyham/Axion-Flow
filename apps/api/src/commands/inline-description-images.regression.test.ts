// A pasted description image remains content, with only authenticated local attachment URLs.
import { newId } from '@rr/shared';
import { storedDescription } from './description.js';

test('keeps an image-only description and canonicalizes its attachment URL', () => {
  const id = newId();
  const html = storedDescription(
    `<img data-attachment-id="${id}" src="https://untrusted.example/image" onerror="alert(1)" alt="captura">`,
  );
  expect(html).toContain(`data-attachment-id="${id}"`);
  expect(html).toContain(`src="/api/v1/attachments/${id}/download"`);
  expect(html).not.toContain('untrusted');
  expect(html).not.toContain('onerror');
  expect(storedDescription(`<img data-attachment-id="${id}" width="160">`)).toContain(
    'width="160"',
  );
  expect(storedDescription(`<img data-attachment-id="${id}" width="9999">`)).not.toContain(
    'width=',
  );
});

test('drops external, data, blob and malformed image sources without an attachment id', () => {
  for (const src of [
    'https://untrusted.example/image',
    'data:image/png;base64,abc',
    'blob:local',
    'javascript:alert(1)',
  ]) {
    expect(storedDescription(`<img src="${src}">`)).toBeNull();
  }
  expect(storedDescription('<img data-attachment-id="not-an-id" src="/anything">')).toBeNull();
});
