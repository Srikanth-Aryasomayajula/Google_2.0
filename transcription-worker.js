const samplesPerSecond = 16000;
const batchSize = 120 * samplesPerSecond;
const options = { chunk_length_s: 27, stride_length_s: 4 };

let model;
let queue = Promise.resolve();
let phase = 'load';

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

async function processAudio(samples, sourceLanguage, live) {
  const { transcribe, Tensor } = model;
  const duration = Math.ceil(samples.length / samplesPerSecond);
  for (let start = 0; start < samples.length; start += batchSize) {
    const audio = samples.subarray(start, start + batchSize);
    const firstSound = audio.findIndex(sample => Math.abs(sample) > 0.0001);
    if (firstSound === -1) continue;

    phase = 'transcribe';
    const progress = live ? ' latest audio…' : ' (' + Math.floor(start / samplesPerSecond) + ' of ' + duration + ' seconds)…';
    report('Transcribing' + progress);
    const language = sourceLanguage === 'auto'
      ? await detectLanguage(transcribe, Tensor, audio, firstSound)
      : sourceLanguage;
    const result = await transcribe(audio, { ...options, language, task: 'transcribe' });
    const text = result.text.trim();
    if (!text) continue;
    self.postMessage({ type: 'text', task: 'transcribe', text });

    if (language === 'german') {
      phase = 'translate';
      report('Preparing English version from' + (live ? progress : ' recorded audio' + progress));
      const result = await transcribe(audio, { ...options, language, task: 'translate' });
      const english = result.text.trim();
      if (english) self.postMessage({ type: 'text', task: 'translate', text: english, showEnglish: true });
    } else if (sourceLanguage === 'auto') {
      self.postMessage({ type: 'text', task: 'translate', text });
    }
  }
}

self.addEventListener('message', ({ data }) => {
  queue = queue.then(async () => {
    if (data.type === 'end') {
      self.postMessage({ type: 'done' });
      return;
    }
    if (!model) {
      phase = 'load';
      model = await loadModel();
    }
    if (data.samples) await processAudio(data.samples, data.sourceLanguage, data.live);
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
