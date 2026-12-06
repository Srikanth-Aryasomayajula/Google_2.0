import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const staticFiles = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ...['script.js', 'live-audio.js', 'transcription-worker.js']
    .map(name => ['/' + name, [name, 'text/javascript; charset=utf-8']]),
  ['/style.css', ['style.css', 'text/css; charset=utf-8']]
]);
const billingMonth = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit'
});

export function configuredProviders(env) {
  const deepLMonthly = Boolean(env.DEEPL_API_FREE_KEY);
  const deepLKey = env.DEEPL_API_FREE_KEY || env.DEEPL_API_DEVELOPER_KEY;
  const options = [
    {
      name: 'Google Translate',
      key: env.GOOGLE_TRANSLATE_API_KEY,
      limit: characterLimit(env.GOOGLE_TRANSLATE_CHARACTER_LIMIT, 500000),
      url: 'https://translation.googleapis.com/language/translate/v2',
      headers: key => ({ 'X-Goog-Api-Key': key }),
      body: text => ({ q: text, source: 'de', target: 'en', format: 'text' }),
      result: data => data.data?.translations?.[0]?.translatedText
    },
    {
      name: 'DeepL',
      key: deepLKey,
      limit: characterLimit(env.DEEPL_CHARACTER_LIMIT, deepLMonthly ? 500000 : 1000000),
      lifetime: !deepLMonthly,
      url: deepLMonthly || deepLKey?.endsWith(':fx')
        ? 'https://api-free.deepl.com/v2/translate' : 'https://api.deepl.com/v2/translate',
      headers: key => ({ Authorization: 'DeepL-Auth-Key ' + key }),
      body: text => ({ text: [text], source_lang: 'DE', target_lang: 'EN-US' }),
      result: data => data.translations?.[0]?.text
    },
    {
      name: 'Microsoft Translator',
      key: env.AZURE_TRANSLATOR_KEY,
      limit: characterLimit(env.AZURE_TRANSLATOR_CHARACTER_LIMIT, 2000000),
      url: 'https://api.cognitive.microsofttranslator.com/translate?api-version=3.0&from=de&to=en',
      headers: key => ({
        'Ocp-Apim-Subscription-Key': key,
        ...(env.AZURE_TRANSLATOR_REGION ? { 'Ocp-Apim-Subscription-Region': env.AZURE_TRANSLATOR_REGION } : {})
      }),
      body: text => [{ Text: text }],
      result: data => data[0]?.translations?.[0]?.text
    }
  ];
  return options.filter(provider => provider.key && provider.limit > 0);
}

function characterLimit(value, maximum) {
  if (value === undefined) return maximum;
  const limit = Number(value);
  if (!Number.isSafeInteger(limit) || limit < 0 || limit > maximum) {
    throw new Error('Configured translation character limit is invalid.');
  }
  return limit;
}

async function loadUsage(path) {
  try {
    const ledger = JSON.parse(await readFile(path, 'utf8'));
    const records = [ledger.used, ledger.lifetime];
    if (typeof ledger.month !== 'string' || records.some(record => !record || Array.isArray(record)
      || typeof record !== 'object'
      || Object.values(record).some(value => !Number.isSafeInteger(value) || value < 0))) {
      throw new Error('Invalid quota ledger.');
    }
    return ledger;
  } catch (error) {
    if (error.code === 'ENOENT') return { month: '', used: {}, lifetime: {} };
    throw error;
  }
}

async function saveUsage(path, ledger) {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = path + '.tmp';
  await writeFile(temporary, JSON.stringify(ledger), { mode: 0o600 });
  await rename(temporary, path);
}

export function createTranslationService(providers, usagePath, fetchProvider = fetch, now = () => new Date()) {
  const retry = new Map();
  let queue = Promise.resolve();

  async function translate(text, signal) {
    const date = now();
    const month = billingMonth.format(date);
    const previous = await loadUsage(usagePath);
    const ledger = previous.month === month ? previous : { month, used: {}, lifetime: previous.lifetime };
    const characters = text.length;

    for (const provider of providers) {
      if (signal?.aborted) return;
      const counts = provider.lifetime ? ledger.lifetime : ledger.used;
      const used = counts[provider.name] ?? 0;
      const cooldown = retry.get(provider.name);
      if (used + characters > provider.limit || (cooldown?.month === month && cooldown.until > date.getTime())) {
        continue;
      }

      // Reserve before sending so a timeout or restart cannot silently refund an upstream request.
      counts[provider.name] = used + characters;
      await saveUsage(usagePath, ledger);
      try {
        const timeout = AbortSignal.timeout(4500);
        const response = await fetchProvider(provider.url, {
          method: 'POST',
          redirect: 'error',
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
          headers: { 'Content-Type': 'application/json', ...provider.headers(provider.key) },
          body: JSON.stringify(provider.body(text))
        });
        if (response.ok) {
          const translation = provider.result(await response.json());
          if (typeof translation === 'string' && translation.trim()) {
            return { translation, provider: provider.name };
          }
        } else {
          const minutes = response.status === 456 ? 60
            : response.status === 403 ? 15
              : response.status === 401 ? 5 : 1;
          retry.set(provider.name, { month, until: date.getTime() + minutes * 60000 });
          await response.body?.cancel();
        }
      } catch {
        if (signal?.aborted) return;
        retry.set(provider.name, { month, until: date.getTime() + 30000 });
      }
    }
  }

  return (text, signal) => {
    const result = queue.then(() => translate(text, signal));
    queue = result.catch(() => {});
    return result;
  };
}

function json(response, status, data) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(data));
}

export function createCompanionServer(providers, usagePath, fetchProvider, onProviderChange = () => {}) {
  const translate = createTranslationService(providers, usagePath, fetchProvider);
  let activeProvider;
  return createServer(async (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    response.setHeader('X-Frame-Options', 'DENY');
    const port = request.socket.localPort;
    const origin = 'http://127.0.0.1:' + port;
    if (request.headers.host !== '127.0.0.1:' + port) {
      json(response, 403, { error: 'Use the local app address.' });
      return;
    }

    const path = request.url.split('?', 1)[0];
    try {
      if (request.method === 'GET' && path === '/api/translation/status') {
        json(response, 200, { mode: providers.length ? 'google-2.0-companion' : 'local-only' });
      } else if (request.method === 'POST' && path === '/api/translation') {
        if (request.headers.origin !== origin || request.headers['content-type'] !== 'application/json') {
          json(response, 403, { error: 'Open the local app to translate.' });
          return;
        }
        request.setEncoding('utf8');
        let body = '';
        for await (const chunk of request) {
          body += chunk;
          if (body.length > 24000) {
            json(response, 413, { error: 'Translation text is too large.' });
            return;
          }
        }
        let text;
        try {
          text = JSON.parse(body)?.text;
        } catch {
          json(response, 400, { error: 'Invalid translation request.' });
          return;
        }
        if (typeof text !== 'string' || !text.trim() || text.length > 5000) {
          json(response, 400, { error: 'Expected up to 5,000 characters of text.' });
          return;
        }
        const abort = new AbortController();
        response.on('close', () => abort.abort());
        const result = await translate(text, abort.signal);
        if (!response.destroyed) {
          const provider = result?.provider ?? 'No cloud provider available (local Whisper fallback)';
          if (provider !== activeProvider) {
            activeProvider = provider;
            onProviderChange(provider);
          }
          if (result) json(response, 200, result);
          else json(response, 503, { error: 'No cloud translation provider is available.' });
        }
      } else if (request.method === 'GET' && staticFiles.has(path)) {
        const [name, type] = staticFiles.get(path);
        const content = await readFile(new URL('./' + name, import.meta.url));
        response.writeHead(200, { 'Content-Type': type });
        response.end(content);
      } else {
        json(response, 404, { error: 'Not found.' });
      }
    } catch {
      if (!response.destroyed && !response.headersSent) {
        json(response, 503, { error: 'Local translation is temporarily unavailable.' });
      }
    }
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = 8787;
  const address = 'http://127.0.0.1:' + port + '/';
  const usagePath = join(homedir(), '.google-2.0', 'translation-usage.json');
  const providers = configuredProviders(process.env);
  const server = createCompanionServer(providers, usagePath, undefined, provider => {
    console.log('Translation provider: ' + provider);
  });
  server.on('error', error => {
    console.error(error.code === 'EADDRINUSE'
      ? 'The local address is already in use. Close the other app window before restarting.'
      : 'Could not start the local app (' + error.code + ').');
    process.exitCode = 1;
  });
  server.listen(port, '127.0.0.1', () => {
    console.log('Open ' + address);
    if (providers.length) {
      console.log('Keys loaded for: ' + providers.map(provider => provider.name).join(', '));
    } else {
      console.log('No provider keys in the environment. Translation uses local Whisper.');
    }
    if (process.platform === 'win32' && process.argv.includes('--open')) {
      const browserEnv = { ...process.env };
      for (const name of ['GOOGLE_TRANSLATE_API_KEY', 'DEEPL_API_FREE_KEY', 'DEEPL_API_DEVELOPER_KEY', 'AZURE_TRANSLATOR_KEY']) {
        delete browserEnv[name];
      }
      execFile('rundll32.exe', ['url.dll,FileProtocolHandler', address], { env: browserEnv, windowsHide: true }, error => {
        if (error) console.log('Open ' + address + ' in your browser.');
      });
    }
  });
}
