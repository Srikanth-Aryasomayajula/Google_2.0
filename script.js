const recordBtn = document.getElementById('recordBtn');
const stopBtn = document.getElementById('stopBtn');
const openBtn = document.getElementById('openBtn');
const recordingFile = document.getElementById('recordingFile');
const captureHint = document.getElementById('captureHint');
const status = document.getElementById('status');
const preview = document.getElementById('preview');
const downloadLink = document.getElementById('downloadLink');
const recordingPanel = document.getElementById('recordingPanel');
const language = document.getElementById('language');
const cancelBtn = document.getElementById('cancelBtn');
const transcriptionStatus = document.getElementById('transcriptionStatus');
const liveResults = document.getElementById('liveResults');
const englishPanel = document.getElementById('englishPanel');
const englishTitle = document.getElementById('englishTitle');
const transcript = document.getElementById('transcript');
const translation = document.getElementById('translation');
const optionsDialog = document.getElementById('recordingOptions');

document.getElementById('optionsBtn').addEventListener('click', () => optionsDialog.showModal());
document.getElementById('closeOptions').addEventListener('click', () => optionsDialog.close());

let session;
let videoUrl;
let recordedAudio;
let transcriptionJob;
let transcriptionArmed = false;

const canCapture = typeof navigator.mediaDevices?.getDisplayMedia === 'function'
  && typeof MediaRecorder !== 'undefined';
if (!canCapture) {
  captureHint.textContent = 'Use your phone’s screen recorder, then open the video here. Close this panel and select About to transcribe it.';
}

function collectRecording(stream) {
  const recorder = new MediaRecorder(stream);
  const chunks = [];
  let error;
  recorder.addEventListener('dataavailable', event => {
    if (event.data.size) chunks.push(event.data);
  });
  recorder.addEventListener('error', event => {
    error = event.error;
  });
  const result = new Promise(resolve => {
    recorder.addEventListener('stop', () => {
      const type = recorder.mimeType || chunks[0]?.type;
      resolve({ blob: new Blob(chunks, { type }), error });
    }, { once: true });
  });
  return { recorder, result };
}

function closeCapture(capture) {
  for (const stream of [capture.display, capture.mic, capture.mixedAudio]) {
    stream?.getTracks().forEach(track => track.stop());
  }
  capture.audioContext?.close().catch(() => {});
}

function clearTranscript() {
  transcriptionStatus.textContent = '';
  transcript.textContent = '';
  translation.textContent = '';
  liveResults.hidden = true;
  transcript.hidden = true;
  englishPanel.hidden = true;
}

function showTranscriptionStatus(message) {
  liveResults.hidden = false;
  transcriptionStatus.textContent = message;
}

function clearRecording() {
  recordedAudio = undefined;
  recordingPanel.hidden = true;
  preview.removeAttribute('src');
  preview.load();
  downloadLink.setAttribute('aria-disabled', 'true');
  downloadLink.removeAttribute('href');
  if (videoUrl) URL.revokeObjectURL(videoUrl);
  videoUrl = undefined;
  clearTranscript();
}

function showRecording(video, audio, downloadName) {
  recordedAudio = audio;
  videoUrl = URL.createObjectURL(video);
  preview.src = videoUrl;
  if (downloadName) {
    downloadLink.href = videoUrl;
    downloadLink.download = downloadName;
    downloadLink.removeAttribute('aria-disabled');
  }
  recordingPanel.hidden = false;
}

openBtn.addEventListener('click', () => recordingFile.click());

recordingFile.addEventListener('change', () => {
  const [file] = recordingFile.files;
  recordingFile.value = '';
  if (!file || session || transcriptionJob) return;
  if (!file.size) {
    status.textContent = 'This recording is empty. Choose another video.';
    return;
  }
  clearRecording();
  showRecording(file, file);
  status.textContent = 'Recording opened on this device. Close this panel and select About to transcribe it.';
});

document.getElementById('aboutBtn').addEventListener('click', () => {
  if (transcriptionJob || session?.finishing) return;
  if (session?.startedAt) {
    transcriptionArmed = false;
    startLiveTranscription(session);
  } else if (recordedAudio && !session) {
    transcriptionArmed = false;
    transcribeSavedRecording();
  } else {
    transcriptionArmed = true;
    showTranscriptionStatus('Transcription will start with your next screen recording.');
  }
});

document.getElementById('clearBtn').addEventListener('click', () => {
  const job = transcriptionJob;
  if (job?.capture) {
    const message = { type: 'clear', epoch: ++job.epoch };
    job.capture.liveNode?.port.postMessage(message);
    job.worker?.postMessage(message);
  } else if (job) {
    finishTranscription(job, 'Transcription cleared.');
  }
  clearTranscript();
});

recordBtn.addEventListener('click', async () => {
  if (session || transcriptionJob) return;
  if (!canCapture) {
    optionsDialog.showModal();
    return;
  }

  const capture = {};
  session = capture;
  recordBtn.disabled = true;
  openBtn.disabled = true;
  status.textContent = 'Choose a screen, window, or tab to share.';

  try {
    capture.display = await navigator.mediaDevices.getDisplayMedia({
      video: true,
      audio: true,
      systemAudio: 'include'
    });

    try {
      capture.mic = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
      });
    } catch {
      // The selected surface can still provide audio if the mic is denied.
    }

    const [videoTrack] = capture.display.getVideoTracks();
    if (videoTrack.readyState !== 'live') throw new Error('Screen sharing ended before recording started.');

    const hasSharedAudio = capture.display.getAudioTracks().length > 0;
    const tracks = [videoTrack];
    if (hasSharedAudio || capture.mic) {
      const context = capture.audioContext = new AudioContext();
      await context.resume();
      const mixed = context.createMediaStreamDestination();
      capture.mixedAudio = mixed.stream;
      const mix = capture.mix = context.createGain();
      mix.connect(mixed);
      if (hasSharedAudio) context.createMediaStreamSource(capture.display).connect(mix);
      if (capture.mic) {
        const gain = context.createGain();
        gain.gain.value = 0.8;
        context.createMediaStreamSource(capture.mic).connect(gain).connect(mix);
      }
      if (context.audioWorklet && typeof OfflineAudioContext !== 'undefined') {
        try {
          await context.audioWorklet.addModule('./live-audio.js');
          capture.liveAvailable = true;
        } catch {
          // A worklet failure must not stop video and audio recording.
        }
      }
      tracks.push(...mixed.stream.getAudioTracks());
      try {
        capture.audio = collectRecording(mixed.stream);
        capture.audio.recorder.start(1000);
      } catch {
        capture.audio = undefined;
      }
    }

    capture.video = collectRecording(new MediaStream(tracks));
    capture.video.recorder.addEventListener('stop', () => finishRecording(capture), { once: true });
    videoTrack.addEventListener('ended', () => finishRecording(capture), { once: true });
    capture.startedAt = new Date();
    capture.video.recorder.start(1000);

    clearRecording();
    stopBtn.disabled = false;
    if (transcriptionArmed) {
      transcriptionArmed = false;
      startLiveTranscription(capture);
    }
    const audio = [
      hasSharedAudio && 'shared audio',
      capture.mic && 'microphone'
    ].filter(Boolean).join(' and ');
    status.textContent = audio ? 'Recording with ' + audio + '.' : 'Recording video only.';
  } catch (error) {
    releaseLiveNode(capture);
    closeCapture(capture);
    session = undefined;
    recordBtn.disabled = false;
    openBtn.disabled = false;
    status.textContent = error.name === 'NotAllowedError'
      ? 'Screen sharing was canceled or blocked.'
      : 'Could not start recording. You can open a saved screen recording instead.';
  }
});

stopBtn.addEventListener('click', () => {
  if (session) finishRecording(session);
});

async function finishRecording(capture) {
  if (session !== capture || capture.finishing) return;
  capture.finishing = true;
  stopBtn.disabled = true;
  status.textContent = 'Preparing recording…';

  const liveEnding = stopLiveTranscription(capture);
  for (const entry of [capture.video, capture.audio]) {
    if (entry && entry.recorder.state !== 'inactive') entry.recorder.stop();
  }
  const [video, audio] = await Promise.all([capture.video.result, capture.audio?.result, liveEnding]);
  closeCapture(capture);

  session = undefined;
  recordBtn.disabled = Boolean(transcriptionJob);
  openBtn.disabled = Boolean(transcriptionJob);
  if (!video.blob.size) {
    status.textContent = 'The browser did not produce a video. Try recording again.';
    return;
  }

  const extension = video.blob.type.includes('mp4') ? 'mp4' : 'webm';
  const date = capture.startedAt.toISOString().slice(0, 19).replaceAll(':', '-');
  const mixedAudio = audio?.blob.size && !audio.error ? audio.blob : undefined;
  showRecording(video.blob, mixedAudio, 'recording-' + date + '.' + extension);
  status.textContent = video.error ? 'Recording ended early. A partial video is available.' : 'Recording ready.';
  if (!recordedAudio && !capture.mixedAudio) {
    showTranscriptionStatus('There is no captured audio available for transcription.');
  }
}

function finishTranscription(job, message) {
  if (transcriptionJob !== job) return;
  if (job.capture) releaseLiveNode(job.capture);
  job.worker?.terminate();
  transcriptionJob = undefined;
  transcriptionStatus.textContent = message;
  cancelBtn.hidden = true;
  recordBtn.disabled = Boolean(session);
  openBtn.disabled = Boolean(session);
  language.disabled = false;
}

function beginTranscription(capture) {
  const job = { capture, sourceLanguage: language.value, epoch: 0 };
  transcriptionJob = job;
  clearTranscript();
  transcript.lang = { german: 'de', english: 'en', auto: '' }[job.sourceLanguage];
  englishTitle.textContent = job.sourceLanguage === 'german' ? 'English translation' : 'English version';
  showTranscriptionStatus(capture ? 'Starting live transcription…' : 'Preparing audio…');
  recordBtn.disabled = true;
  openBtn.disabled = true;
  language.disabled = true;
  cancelBtn.hidden = false;
  return job;
}

function startWorker(job) {
  try {
    job.worker = new Worker('./transcription-worker.js', { type: 'module' });
  } catch {
    finishTranscription(job, 'Could not start the local transcription worker.');
    return false;
  }
  job.worker.addEventListener('error', () => {
    finishTranscription(job, 'Could not load the transcription runtime. Check your connection and retry.');
  });
  job.worker.addEventListener('message', ({ data }) => {
    if (transcriptionJob !== job) return;
    if (data.type === 'status') transcriptionStatus.textContent = data.message;
    if (data.type === 'text') {
      if (data.epoch !== job.epoch) return;
      liveResults.hidden = false;
      const target = data.task === 'translate' ? translation : transcript;
      const follow = target.scrollHeight - target.scrollTop - target.clientHeight < 16;
      target.textContent += (target.textContent ? '\n\n' : '') + data.text;
      if (target === transcript) transcript.hidden = false;
      if (data.showEnglish) englishPanel.hidden = false;
      if (follow) target.scrollTop = target.scrollHeight;
    }
    if (data.type === 'done') {
      finishTranscription(job, transcript.textContent ? 'Transcription complete.' : 'No speech detected.');
    }
    if (data.type === 'error') finishTranscription(job, data.message);
  });
  return true;
}

async function resampleLiveAudio(samples, sampleRate) {
  if (sampleRate === 16000) return samples;
  const length = Math.max(1, Math.round(samples.length * 16000 / sampleRate));
  const context = new OfflineAudioContext(1, length, 16000);
  const audio = context.createBuffer(1, samples.length, sampleRate);
  audio.copyToChannel(samples, 0);
  const source = context.createBufferSource();
  source.buffer = audio;
  source.connect(context.destination);
  source.start();
  return (await context.startRendering()).getChannelData(0);
}

function startLiveTranscription(capture) {
  if (!capture.liveAvailable) {
    showTranscriptionStatus(capture.mixedAudio
      ? 'Live transcription is unavailable here. Select About after stopping to transcribe the recording.'
      : 'No microphone or shared audio was captured.');
    return;
  }
  try {
    capture.liveNode = new AudioWorkletNode(capture.audioContext, 'live-audio', {
      channelCount: 1,
      channelCountMode: 'explicit'
    });
  } catch {
    showTranscriptionStatus('Could not start live audio. Select About after stopping to transcribe the recording.');
    return;
  }
  const job = capture.liveJob = beginTranscription(capture);
  if (!startWorker(job)) return;
  job.audioQueue = Promise.resolve();
  const node = capture.liveNode;
  node.port.onmessage = ({ data }) => {
    if (data.type === 'end') {
      capture.resolveLiveEnd?.();
      return;
    }
    job.audioQueue = job.audioQueue.then(async () => {
      if (transcriptionJob !== job || data.epoch !== job.epoch) return;
      const samples = await resampleLiveAudio(data.samples, capture.audioContext.sampleRate);
      if (transcriptionJob === job && data.epoch === job.epoch) {
        job.worker.postMessage({ samples, live: true, sourceLanguage: job.sourceLanguage, epoch: data.epoch }, [samples.buffer]);
      }
    }).catch(() => finishTranscription(job, 'Could not prepare live audio. The recording can still be transcribed after stopping.'));
  };
  node.addEventListener('processorerror', () => {
    finishTranscription(job, 'Live audio stopped. The recording can still be transcribed after stopping.');
  });
  try {
    node.connect(capture.audioContext.destination);
    capture.mix.connect(node);
    capture.liveConnected = true;
    job.worker.postMessage({ live: true });
  } catch {
    finishTranscription(job, 'Could not start live audio. The recording can still be transcribed after stopping.');
  }
}

function releaseLiveNode(capture) {
  const node = capture.liveNode;
  if (!node) return;
  if (capture.liveConnected) capture.mix.disconnect(node);
  node.disconnect();
  node.port.close();
  capture.liveNode = undefined;
  capture.liveConnected = false;
  capture.resolveLiveEnd?.();
}

async function stopLiveTranscription(capture) {
  const job = capture.liveJob;
  if (!capture.liveNode || transcriptionJob !== job) return;
  await new Promise(resolve => {
    const timer = setTimeout(resolve, 350);
    capture.resolveLiveEnd = () => {
      clearTimeout(timer);
      resolve();
    };
    capture.liveNode.port.postMessage({ type: 'end' });
  });
  releaseLiveNode(capture);
  await job.audioQueue;
  if (transcriptionJob === job) job.worker.postMessage({ type: 'end' });
}

async function prepareAudio(source) {
  if (source instanceof File && /\.(mov|mp4)$/i.test(source.name)) {
    try {
      // Rewrap the primary audio track for Safari and avoid loading the video frames into memory.
      const { ALL_FORMATS, BlobSource, BufferTarget, Conversion, Input, Mp4OutputFormat, Output } =
        await import('https://cdn.jsdelivr.net/npm/mediabunny@1.66.5/+esm');
      const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(source) });
      try {
        const target = new BufferTarget();
        const output = new Output({ format: new Mp4OutputFormat(), target });
        const conversion = await Conversion.init({ input, output, tracks: 'primary', video: { discard: true } });
        if (conversion.isValid) {
          await conversion.execute();
          if (target.buffer) return target.buffer;
        }
      } finally {
        input.dispose();
      }
    } catch {
      // Some recordings can still be decoded directly by the browser.
    }
  }
  return source.arrayBuffer();
}

cancelBtn.addEventListener('click', () => {
  if (transcriptionJob) finishTranscription(transcriptionJob, 'Transcription canceled.');
});

async function transcribeSavedRecording() {
  if (!recordedAudio || session || transcriptionJob) return;
  if (typeof OfflineAudioContext === 'undefined') {
    showTranscriptionStatus('This browser has no Web Audio decoder. Try opening the recording in an updated browser.');
    return;
  }

  optionsDialog.close();
  const job = beginTranscription();

  try {
    const decodeContext = new OfflineAudioContext(1, 1, 16000);
    const audio = await prepareAudio(recordedAudio);
    if (transcriptionJob !== job) return;
    const decoded = await decodeContext.decodeAudioData(audio);
    if (transcriptionJob !== job) return;

    const samples = new Float32Array(decoded.length);
    for (let channel = 0; channel < decoded.numberOfChannels; channel++) {
      const data = decoded.getChannelData(channel);
      for (let i = 0; i < samples.length; i++) samples[i] += data[i] / decoded.numberOfChannels;
    }

    if (startWorker(job)) job.worker.postMessage({ samples, sourceLanguage: job.sourceLanguage, epoch: job.epoch }, [samples.buffer]);
  } catch {
    finishTranscription(job, 'Could not read the audio. Check that the video contains sound, or try an MP4 recording with AAC audio.');
  }
}
