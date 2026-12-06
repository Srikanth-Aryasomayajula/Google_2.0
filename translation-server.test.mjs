import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rmdir, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { configuredProviders, createCompanionServer, createTranslationService } from './translation-server.mjs';

const env = {
  GOOGLE_TRANSLATE_API_KEY: 'test-google',
  GOOGLE_TRANSLATE_CHARACTER_LIMIT: '6',
  DEEPL_API_DEVELOPER_KEY: 'test-deepl',
  DEEPL_CHARACTER_LIMIT: '6',
  AZURE_TRANSLATOR_KEY: 'test-azure'
};

async function usageFile(t) {
  const directory = await mkdtemp(join(tmpdir(), 'google-2-translation-'));
  const path = join(directory, 'usage.json');
  t.after(async () => {
    await unlink(path).catch(error => { if (error.code !== 'ENOENT') throw error; });
    await rmdir(directory);
  });
  return path;
}

function providerResponse(url) {
  if (url.includes('googleapis.com')) {
    return Response.json({ data: { translations: [{ translatedText: 'Hello!' }] } });
  }
  if (url.includes('deepl.com')) return Response.json({ translations: [{ text: 'Hello!' }] });
  return Response.json([{ translations: [{ text: 'Hello!' }] }]);
}

test('quota fallback is serialized and survives restarting the service', async t => {
  const path = await usageFile(t);
  const providers = configuredProviders(env);
  const calls = [];
  const send = async url => {
    calls.push(url);
    return providerResponse(url);
  };
  let translate = createTranslationService(providers, path, send);
  const results = await Promise.all([translate('Hallo!'), translate('Hallo!')]);
  assert.deepEqual(results.map(result => result.provider), ['Google Translate', 'DeepL']);
  translate = createTranslationService(providers, path, send);
  assert.equal((await translate('Hallo!')).provider, 'Microsoft Translator');
  assert.equal(calls.length, 3);
});

test('new months reset monthly usage while the DeepL Developer allowance remains spent', async t => {
  const path = await usageFile(t);
  let date = new Date('2026-12-31T23:59:59Z');
  const translate = createTranslationService(configuredProviders(env), path, async url => providerResponse(url), () => date);
  assert.equal((await translate('Hallo!')).provider, 'Google Translate');
  assert.equal((await translate('Hallo!')).provider, 'DeepL');
  date = new Date('2027-01-01T07:59:59Z');
  assert.equal((await translate('Hallo!')).provider, 'Microsoft Translator');
  date = new Date('2027-01-01T08:00:00Z');
  assert.equal((await translate('Hallo!')).provider, 'Google Translate');
  assert.equal((await translate('Hallo!')).provider, 'Microsoft Translator');
  assert.equal(JSON.parse(await readFile(path, 'utf8')).lifetime.DeepL, 6);
});

test('quota and rate responses advance to the next provider', async t => {
  const path = await usageFile(t);
  const calls = [];
  const translate = createTranslationService(configuredProviders(env), path, async (url, request) => {
    calls.push(url);
    if (url.includes('googleapis.com')) {
      assert.equal(request.headers['X-Goog-Api-Key'], 'test-google');
      assert.deepEqual(JSON.parse(request.body), { q: 'Grüße', source: 'de', target: 'en', format: 'text' });
      return new Response(null, { status: 429 });
    }
    if (url.includes('deepl.com')) {
      assert.equal(request.headers.Authorization, 'DeepL-Auth-Key test-deepl');
      return new Response(null, { status: 456 });
    }
    assert.equal(request.headers['Ocp-Apim-Subscription-Key'], 'test-azure');
    return providerResponse(url);
  });
  assert.equal((await translate('Grüße')).provider, 'Microsoft Translator');
  assert.equal((await translate('Hallo')).provider, 'Microsoft Translator');
  assert.equal(calls.length, 4);
});

test('the companion only accepts same-origin text and does not serve credentials', async t => {
  const path = await usageFile(t);
  const providers = configuredProviders({ GOOGLE_TRANSLATE_API_KEY: 'test-google' });
  let calls = 0;
  const activeProviders = [];
  const server = createCompanionServer(providers, path, async (url, request) => {
    calls++;
    assert.equal(JSON.parse(request.body).q, 'Grüße');
    return providerResponse(url);
  }, provider => activeProviders.push(provider)).listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => server.close(resolve)));
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  const status = await fetch(origin + '/api/translation/status');
  assert.deepEqual(await status.json(), { mode: 'google-2.0-companion' });
  const denied = await fetch(origin + '/api/translation', {
    method: 'POST',
    headers: { Origin: 'https://other.example', 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: 'Grüße' })
  });
  assert.equal(denied.status, 403);
  assert.equal(calls, 0);
  const reply = await fetch(origin + '/api/translation', {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: 'Grüße' })
  });
  assert.deepEqual(await reply.json(), { translation: 'Hello!', provider: 'Google Translate' });
  assert.deepEqual(activeProviders, ['Google Translate']);
  assert.equal((await fetch(origin + '/.env')).status, 404);
  assert.equal((await fetch(origin + '/translation-server.mjs')).status, 404);
  assert.equal(calls, 1);
});
