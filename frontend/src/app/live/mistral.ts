import {
  readTableAnswer,
  TABLE_PROMPT,
  TABLE_SCHEMA,
  type TableReading,
} from '../vision/ai-table';

export const MISTRAL_URL = 'https://api.mistral.ai';
/** A reading takes a few seconds. After this time (ms) the page goes on without it. */
const TIMEOUT = 45_000;

/** Ready to show to the user. */
export class MistralError extends Error {}

export interface MistralAnswer {
  reading: TableReading | null;
  text: string;
  usage?: { prompt_tokens: number; completion_tokens: number };
}

/**
 * Lets a vision model of Mistral read the table from one picture (data URL, see `READING_SIZE`).
 * `aspect` is width / height of the part of the picture that is not padding.
 */
export async function askMistral(
  picture: string,
  aspect: number,
  model: string,
  key: string | null,
  url = MISTRAL_URL,
): Promise<MistralAnswer> {
  let response: Response;
  let body;
  try {
    response = await fetch(url + '/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(key && { Authorization: 'Bearer ' + key }),
      },
      body: JSON.stringify({
        model,
        // More thinking takes up to a minute and does not measure better.
        reasoning_effort: 'low',
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: TABLE_PROMPT },
              { type: 'image_url', image_url: picture },
            ],
          },
        ],
        response_format: {
          type: 'json_schema',
          json_schema: { name: 'table', schema: TABLE_SCHEMA, strict: true },
        },
      }),
      signal: AbortSignal.timeout(TIMEOUT),
    });
    body = await response.json();
  } catch {
    throw new MistralError('Mistral ist nicht erreichbar. Prüfe die Internetverbindung.');
  }
  if (response.status === 401 || response.status === 403)
    throw new MistralError(
      url === MISTRAL_URL
        ? 'Mistral lehnt den API-Key ab. Prüfe ihn unter „KI einrichten“.'
        : 'Deine Anmeldung ist abgelaufen. Melde dich unter „Konto“ neu an.',
    );
  if (response.status === 402 || response.status === 429)
    throw new MistralError(
      'Zu viele Anfragen oder das Guthaben bei Mistral ist aufgebraucht. Versuche es später erneut.',
    );
  if (!response.ok)
    throw new MistralError(`Mistral hat die Anfrage abgelehnt (Fehler ${response.status}).`);
  // Reasoning models answer in parts, the thoughts come before the text.
  const content = body.choices?.[0]?.message?.content;
  const text = Array.isArray(content)
    ? content.map((part) => part.text ?? '').join('')
    : String(content ?? '');
  return { reading: readTableAnswer(text, aspect), text, usage: body.usage };
}
