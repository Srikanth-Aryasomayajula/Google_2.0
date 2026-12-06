# Screen Notes

Screen Notes records a screen, window, or tab with optional microphone and shared audio. It can transcribe German or English and produce an English version of German speech in the browser.

## Record and transcribe

1. Open the site in desktop Chrome over HTTPS or open a local copy from localhost.
2. Select **Record screen**, choose what to share, and turn on audio sharing if the picker offers it. Allow microphone access if you want your voice included.
3. Select **Stop recording** or stop sharing from the browser. Play back or download the video.
4. Choose **Auto-detect**, **German**, or **English**, then select **Transcribe on this device**. Auto-detect chooses between German and English in sections of up to two minutes and shows an English version if it finds German. German mode always translates, and English mode produces the original transcript only. You can switch the language and retry using the same recording.

Screen and system audio availability depends on the selected source, browser, and operating system. If call audio is missing from the preview, it is also missing from the transcript. The speech model can mishear jargon, names, overlapping speakers, or mixed-language passages. Long recordings take longer and need more memory because the browser holds the recording and decoded audio. Save what you need before reloading or replacing the recording.

## Use on an iPhone or Android phone

1. Make a video using your phone’s **Screen Recording** control and choose an audio source if available. [iPhone screen recording](https://support.apple.com/en-ie/102653) · [Android screen recording](https://support.google.com/android/answer/9075928?hl=en).
2. Open Screen Notes in the phone’s browser. Tap **Open recording** and choose the saved video from Photos or Files. Then tap **Transcribe on this device**.

Safari on iOS 27 also exposes browser screen sharing. Chrome for Android requires the phone’s built-in screen recorder. If an app or device limits recording audio, the transcript can only include sound in the saved file. On memory-constrained phones, use shorter clips and keep the page open while it processes. [Browser screen capture compatibility](https://web-platform-dx.github.io/web-features-explorer/features/screen-capture/).

## Local processing

The page holds recordings and transcripts in memory. It downloads the pinned Transformers.js runtime from jsDelivr and Whisper model files from Hugging Face when you request transcription. For imported MP4 and MOV files, it also uses Mediabunny from jsDelivr to prepare the primary audio track without loading the entire video into memory when extraction is supported. The first run downloads roughly 100 MB. Browser caches may reuse the files, subject to available storage and browser policies. These hosts receive ordinary asset requests. The app runs inference in a Web Worker and does not send audio, video, or text to them.

The site uses no API key or backend. GitHub Pages serves static files, so any future service that requires a secret would need a separate backend instead of embedding the credential in the page.

## Develop and publish

No package installation or compilation is required. Run `python -m http.server 8000` from the repository root and visit `http://localhost:8000`. Run `node --check script.js`, `node --check transcription-worker.js`, and `git diff --check` for static checks.

GitHub Pages publishes from the root of `main`. Push the static files to that branch and check the Pages deployment in the repository’s Actions tab. [GitHub Pages publishing settings](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site).
