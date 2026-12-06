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
const transcribeBtn = document.getElementById('transcribeBtn');
const cancelBtn = document.getElementById('cancelBtn');
const transcriptionStatus = document.getElementById('transcriptionStatus');
const transcriptPanel = document.getElementById('transcriptPanel');
const englishPanel = document.getElementById('englishPanel');
const englishTitle = document.getElementById('englishTitle');
const transcript = document.getElementById('transcript');
const translation = document.getElementById('translation');

let session;
let videoUrl;
let recordedAudio;
let transcriptionJob;

const canCapture = typeof navigator.mediaDevices?.getDisplayMedia === 'function'
  && typeof MediaRecorder !== 'undefined';
if (!canCapture) {
  recordBtn.hidden = true;
  stopBtn.hidden = true;
  captureHint.textContent = 'Use your phone’s screen recorder, then open the video here to transcribe it.';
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
  transcriptPanel.hidden = true;
  englishPanel.hidden = true;
}

function clearRecording() {
  recordedAudio = undefined;
  recordingPanel.hidden = true;
  transcribeBtn.hidden = true;
  preview.removeAttribute('src');
  preview.load();
  downloadLink.removeAttribute('href');
  if (videoUrl) URL.revokeObjectURL(videoUrl);
  videoUrl = undefined;
  clearTranscript();
}

function showRecording(video, audio, downloadName) {
  recordedAudio = audio;
  videoUrl = URL.createObjectURL(video);
  preview.src = videoUrl;
  downloadLink.hidden = !downloadName;
  if (downloadName) {
    downloadLink.href = videoUrl;
    downloadLink.download = downloadName;
  }
  recordingPanel.hidden = false;
  transcribeBtn.hidden = !recordedAudio;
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
  status.textContent = 'Recording opened on this device.';
});

recordBtn.addEventListener('click', async () => {
  if (!canCapture || session || transcriptionJob) return;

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
      if (hasSharedAudio) context.createMediaStreamSource(capture.display).connect(mixed);
      if (capture.mic) {
        const gain = context.createGain();
        gain.gain.value = 0.8;
        context.createMediaStreamSource(capture.mic).connect(gain).connect(mixed);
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
    const audio = [
      hasSharedAudio && 'shared audio',
      capture.mic && 'microphone'
    ].filter(Boolean).join(' and ');
    status.textContent = audio ? 'Recording with ' + audio + '.' : 'Recording video only.';
  } catch (error) {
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

  for (const entry of [capture.video, capture.audio]) {
    if (entry && entry.recorder.state !== 'inactive') entry.recorder.stop();
  }
  const [video, audio] = await Promise.all([capture.video.result, capture.audio?.result]);
  closeCapture(capture);

  session = undefined;
  recordBtn.disabled = false;
  openBtn.disabled = false;
  if (!video.blob.size) {
    status.textContent = 'The browser did not produce a video. Try recording again.';
    return;
  }

  const extension = video.blob.type.includes('mp4') ? 'mp4' : 'webm';
  const date = capture.startedAt.toISOString().slice(0, 19).replaceAll(':', '-');
  const mixedAudio = audio?.blob.size && !audio.error ? audio.blob : undefined;
  showRecording(video.blob, mixedAudio, 'recording-' + date + '.' + extension);
  status.textContent = video.error ? 'Recording ended early. A partial video is available.' : 'Recording ready.';
  if (!recordedAudio) transcriptionStatus.textContent = 'There is no captured audio available for transcription.';
}

function finishTranscription(job, message) {
  if (transcriptionJob !== job) return;
  job.worker?.terminate();
  transcriptionJob = undefined;
  transcriptionStatus.textContent = message;
  transcribeBtn.disabled = false;
  cancelBtn.hidden = true;
  recordBtn.disabled = false;
  openBtn.disabled = false;
  language.disabled = false;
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

transcribeBtn.addEventListener('click', async () => {
  if (!recordedAudio || session || transcriptionJob) return;
  if (typeof OfflineAudioContext === 'undefined') {
    transcriptionStatus.textContent = 'This browser has no Web Audio decoder. Try opening the recording in an updated browser.';
    return;
  }

  const job = {};
  transcriptionJob = job;
  const sourceLanguage = language.value;
  clearTranscript();
  transcript.lang = { german: 'de', english: 'en', auto: '' }[sourceLanguage];
  englishTitle.textContent = sourceLanguage === 'german' ? 'English translation' : 'English version';
  transcriptionStatus.textContent = 'Preparing audio…';
  transcribeBtn.disabled = true;
  recordBtn.disabled = true;
  openBtn.disabled = true;
  language.disabled = true;
  cancelBtn.hidden = false;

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

    const worker = job.worker = new Worker('./transcription-worker.js', { type: 'module' });
    worker.addEventListener('error', () => {
      finishTranscription(job, 'Could not load the transcription runtime. Check your connection and retry.');
    });
    worker.addEventListener('message', ({ data }) => {
      if (transcriptionJob !== job) return;
      if (data.type === 'status') transcriptionStatus.textContent = data.message;
      if (data.type === 'text') {
        const target = data.task === 'translate' ? translation : transcript;
        target.textContent += (target.textContent ? '\n\n' : '') + data.text;
        transcriptPanel.hidden = false;
        if (data.showEnglish) englishPanel.hidden = false;
      }
      if (data.type === 'done') {
        finishTranscription(job, transcript.textContent ? 'Transcription complete.' : 'No speech detected.');
      }
      if (data.type === 'error') finishTranscription(job, data.message);
    });
    worker.postMessage({ samples, sourceLanguage }, [samples.buffer]);
  } catch {
    finishTranscription(job, 'Could not read the audio. Check that the video contains sound, or try an MP4 recording with AAC audio.');
  }
});
