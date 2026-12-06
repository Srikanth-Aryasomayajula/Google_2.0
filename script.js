const recordBtn = document.getElementById('recordBtn');
const stopBtn = document.getElementById('stopBtn');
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

recordBtn.addEventListener('click', async () => {
  if (session || transcriptionJob) return;
  if (!navigator.mediaDevices?.getDisplayMedia || typeof MediaRecorder === 'undefined') {
    status.textContent = 'Screen recording requires a supported desktop browser on HTTPS or localhost.';
    return;
  }

  const capture = {};
  session = capture;
  recordBtn.disabled = true;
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
    status.textContent = error.name === 'NotAllowedError'
      ? 'Screen sharing was canceled or blocked.'
      : 'Could not start recording. ' + error.message;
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
  if (!video.blob.size) {
    status.textContent = 'The browser did not produce a video. Try recording again.';
    return;
  }

  recordedAudio = audio?.blob.size && !audio.error ? audio.blob : undefined;
  videoUrl = URL.createObjectURL(video.blob);
  preview.src = videoUrl;
  downloadLink.href = videoUrl;
  const extension = video.blob.type.includes('mp4') ? 'mp4' : 'webm';
  const date = capture.startedAt.toISOString().slice(0, 19).replaceAll(':', '-');
  downloadLink.download = 'recording-' + date + '.' + extension;
  recordingPanel.hidden = false;
  transcribeBtn.hidden = !recordedAudio;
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
  language.disabled = false;
}

cancelBtn.addEventListener('click', () => {
  if (transcriptionJob) finishTranscription(transcriptionJob, 'Transcription canceled.');
});

transcribeBtn.addEventListener('click', async () => {
  if (!recordedAudio || session || transcriptionJob) return;

  const job = {};
  transcriptionJob = job;
  const sourceLanguage = language.value;
  clearTranscript();
  transcript.lang = { german: 'de', english: 'en', auto: '' }[sourceLanguage];
  englishTitle.textContent = sourceLanguage === 'german' ? 'English translation' : 'English version';
  transcriptionStatus.textContent = 'Preparing audio…';
  transcribeBtn.disabled = true;
  recordBtn.disabled = true;
  language.disabled = true;
  cancelBtn.hidden = false;

  try {
    const decodeContext = new OfflineAudioContext(1, 1, 16000);
    const decoded = await decodeContext.decodeAudioData(await recordedAudio.arrayBuffer());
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
    finishTranscription(job, 'Could not prepare the recorded audio for transcription. The video is available above.');
  }
});
