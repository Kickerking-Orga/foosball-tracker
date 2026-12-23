import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const api = JSON.parse(readFileSync(new URL('proxy.conf.json', import.meta.url), 'utf8'));
const file = join(homedir(), '.config/kicker-tracker/mistral.key');
const key =
  process.env.MISTRAL_API_KEY || (existsSync(file) ? readFileSync(file, 'utf8').trim() : '');

/**
 * Only for `pnpm start:examples`, which listens on this computer alone. The server adds the API key
 * to requests of the app, so the key never reaches the browser. Other websites get no access.
 */
export default {
  ...api,
  ...(key && {
    '/mistral': {
      target: 'https://api.mistral.ai',
      changeOrigin: true,
      pathRewrite: { '^/mistral': '' },
      headers: { Authorization: 'Bearer ' + key },
      bypass: (request) => (request.headers['sec-fetch-site'] === 'same-origin' ? undefined : false),
      configure: (proxy) =>
        proxy.on('proxyReq', (request) =>
          ['cookie', 'origin', 'referer'].forEach((name) => request.removeHeader(name)),
        ),
    },
  }),
};
