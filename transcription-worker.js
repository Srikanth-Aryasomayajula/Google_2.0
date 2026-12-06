const samplesPerSecond = 16000;
const batchSize = 120 * samplesPerSecond;
const options = { chunk_length_s: 27, stride_length_s: 4 };

let model;
let queue = Promise.resolve();
let phase = 'load';
let cloudEnabled;
let epoch = 0;

function report(message) {
  self.postMessage({ type: 'status', message });
}

async function loadModel() {
  report('Loading the speech model. The first run downloads about 100 MB…');
  const { env, pipeline, Tensor } = await import('https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.7.6');
  env.allowLocalModels = false;
  env.backends.onnx.wasm.numThreads = 1;
  const transcribe = await pipeline('automatic-speech-recognition', 'onnx-community/whisper-base', {
    device: 'wasm',
    dtype: 'q8',
    revision: '1846881b6b3a3024392c1eea3ad983695bc23925'
  });
  return { transcribe, Tensor };
}

async function detectLanguage({ model, processor }, Tensor, audio, firstSound) {
  // Whisper predicts a language token immediately after the start token.
  const { decoder_start_token_id, lang_to_id } = model.generation_config;
  const sample = audio.subarray(firstSound, firstSound + 30 * samplesPerSecond);
  const { input_features } = await processor(sample);
  const decoder_input_ids = new Tensor('int64', [BigInt(decoder_start_token_id)], [1, 1]);
  const { logits } = await model({ input_features, decoder_input_ids });
  return logits.data[lang_to_id['<|de|>']] > logits.data[lang_to_id['<|en|>']]
    ? 'german' : 'english';
}

async function detectCompanion() {
  if (self.location.hostname !== '127.0.0.1' || self.location.protocol !== 'http:') return false;
  try {
    const response = await fetch('./api/translation/status', { signal: AbortSignal.timeout(1000) });
    return response.ok && (await response.json()).mode === 'google-2.0-companion';
  } catch {
    return false;
  }
}

async function translateWithCompanion(text) {
  if (!cloudEnabled) return;
  try {
    const response = await fetch('./api/translation', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
      signal: AbortSignal.timeout(15500)
    });
    if (response.ok) return (await response.json()).translation;
  } catch {
    // Keep the recording usable if the local service is unavailable.
  }
}

async function processAudio(samples, sourceLanguage, live, captionEpoch) {
  const { transcribe, Tensor } = model;
  const duration = Math.ceil(samples.length / samplesPerSecond);
  for (let start = 0; start < samples.length; start += batchSize) {
    if (captionEpoch !== epoch) return;
    const audio = samples.subarray(start, start + batchSize);
    const firstSound = audio.findIndex(sample => Math.abs(sample) > 0.0001);
    if (firstSound === -1) continue;

    phase = 'transcribe';
    const progress = live ? ' latest audio…' : ' (' + Math.floor(start / samplesPerSecond) + ' of ' + duration + ' seconds)…';
    report('Transcribing' + progress);
    const language = sourceLanguage === 'auto'
      ? await detectLanguage(transcribe, Tensor, audio, firstSound)
      : sourceLanguage;
    if (captionEpoch !== epoch) return;
    const result = await transcribe(audio, { ...options, language, task: 'transcribe' });
    const text = result.text.trim();
    if (captionEpoch !== epoch) return;
    if (!text) continue;
    self.postMessage({ type: 'text', task: 'transcribe', text, epoch: captionEpoch });

    if (language === 'german') {
      phase = 'translate';
      report('Preparing English version from' + (live ? progress : ' recorded audio' + progress));
      let english = await translateWithCompanion(text);
      if (captionEpoch !== epoch) return;
      if (!english) {
        const result = await transcribe(audio, { ...options, language, task: 'translate' });
        english = result.text.trim();
      }
      if (english && captionEpoch === epoch) {
        self.postMessage({ type: 'text', task: 'translate', text: english, showEnglish: true, epoch: captionEpoch });
      }
    } else if (sourceLanguage === 'auto') {
      self.postMessage({ type: 'text', task: 'translate', text, epoch: captionEpoch });
    }
  }
}

self.addEventListener('message', ({ data }) => {
  if (data.type === 'clear') {
    epoch = data.epoch;
    return;
  }
  queue = queue.then(async () => {
    if (data.type === 'end') {
      self.postMessage({ type: 'done' });
      return;
    }
    if (!model) {
      phase = 'load';
      [model, cloudEnabled] = await Promise.all([loadModel(), detectCompanion()]);
    }
    if (data.samples) await processAudio(data.samples, data.sourceLanguage, data.live, data.epoch);
    if (data.live) report('Listening for speech…');
    else self.postMessage({ type: 'done' });
  }).catch(() => {
    const messages = {
      load: 'Could not load the speech model. Check that Hugging Face and jsDelivr are reachable, then retry.',
      transcribe: 'Transcription stopped before finishing. Text processed so far is available below.',
      translate: 'Translation stopped before finishing. Text processed so far is available below.'
    };
    self.postMessage({ type: 'error', message: messages[phase] });
  });
});
