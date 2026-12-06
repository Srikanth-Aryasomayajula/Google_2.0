# Google_2.0

This page records a screen, window, or tab with optional microphone and shared audio. It transcribes German or English during the recording and translates German to English in the browser.

## Record and view the live transcript

1. Open the site over HTTPS or open a local copy from localhost. To set the spoken language, select **Deutsch** below the search bar and choose **Auto-detect**, **German**, or **English**. Close the options when ready.
2. Select **Google Search**, choose what to share, and turn on audio sharing if the browser offers it. Allow microphone access if you want your voice included.
3. The original transcript appears on the left and the English translation appears on the right when German speech is translated. On narrower screens, both appear below the search controls.
4. Select **I'm Feeling Lucky** to stop, or stop sharing through the browser. **Settings** then appears below the search controls and downloads the video. Any queued audio can finish processing after you stop.

Live transcription needs screen sharing and Web Audio. It processes segments of about 6–12 seconds plus inference time. The first run downloads roughly 100 MB, so text can take longer to appear while the model loads. A slower device can fall behind on long recordings. Recordings and transcripts are held in memory. Save what you need before reloading or replacing the recording. Only audio captured in the browser’s mix can be transcribed.

## Use on an iPhone or Android phone

Safari on iOS 27 exposes browser screen sharing. Chrome for Android requires the phone’s built-in screen recorder. If you have a saved video, select **Deutsch**, select **Open recording**, and choose the file. **Transcribe recording** processes that video after capture. [Browser compatibility](https://web-platform-dx.github.io/web-features-explorer/features/screen-capture/) · [iPhone screen recording](https://support.apple.com/en-ie/102653) · [Android screen recording](https://support.google.com/android/answer/9075928?hl=en).

## Local processing

The page downloads the pinned Transformers.js runtime from jsDelivr and Whisper model files from Hugging Face when transcription starts. For imported MP4 and MOV files, Mediabunny prepares the primary audio track when extraction is supported. Browser caches may reuse these files. The app runs inference in a Web Worker and keeps audio, video, and transcripts on your device. It uses no API key or backend.

## Develop and publish

No package installation or compilation is required. Run `python -m http.server 8000` from the repository root and visit `http://localhost:8000`. Run `node --check script.js`, `node --check live-audio.js`, `node --check transcription-worker.js`, and `git diff --check` for static checks.

GitHub Pages publishes from the root of `main`. Check the Pages deployment in the repository’s Actions tab after pushing. [GitHub Pages publishing settings](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site).
