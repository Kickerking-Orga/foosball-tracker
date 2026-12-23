import { afterEach, expect, it, vi } from 'vitest';
import { askMistral } from './mistral';

afterEach(() => vi.unstubAllGlobals());

const reply = (status: number, body: unknown) => {
  const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status }));
  vi.stubGlobal('fetch', fetch);
  return fetch;
};

it('sends the picture with the key and reads the text after the thoughts', async () => {
  const content = [
    { type: 'thinking', thinking: [{ type: 'text', text: '{"brand": "tornado"}' }] },
    { type: 'text', text: '{"brand": "garlando"}' },
  ];
  const fetch = reply(200, { choices: [{ message: { content } }] });
  const { reading } = await askMistral('data:image/jpeg;base64,AA', 1, 'mistral-5-nano', 'geheim');
  expect(reading?.brand).toBe('garlando');
  const [url, request] = fetch.mock.calls[0]!;
  expect(url).toBe('https://api.mistral.ai/v1/chat/completions');
  expect(request.headers.Authorization).toBe('Bearer geheim');
  expect(JSON.parse(request.body).messages[0].content[1].image_url).toContain('base64,AA');
});

it('explains a refused key and a missing connection', async () => {
  reply(401, { detail: 'Unauthorized' });
  await expect(askMistral('', 1, 'm', 'falsch')).rejects.toThrow('API-Key');
  reply(401, {});
  await expect(askMistral('', 1, 'm', 'alt', '/api/mistral')).rejects.toThrow('Anmeldung');
  reply(429, {});
  await expect(askMistral('', 1, 'm', 'k')).rejects.toThrow('Zu viele Anfragen');
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
  await expect(askMistral('', 1, 'm', 'k')).rejects.toThrow('nicht erreichbar');
});
