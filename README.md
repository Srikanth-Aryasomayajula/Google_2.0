# Google_2.0

This page records a screen, window, or tab with optional microphone and shared audio. It can transcribe German or English during a recording and translate German to English.

## Use the page

1. Select **Google Search**, choose what to share, and turn on audio sharing if the browser offers it. Allow microphone access if you want your voice included.
2. Select **About** to start live transcription and translation. Selecting **About** before the first recording arms it for the next recording. The original transcript appears on the left and English appears on the right when German is translated. On narrower screens, both appear below the search controls.
3. Select **Images** to clear both text panels. If live transcription is on, it continues with new audio.
4. Select **I'm Feeling Lucky** to stop, or stop sharing through the browser. Select **Gmail** to download the video. Any queued audio can finish processing after you stop.

Select **Deutsch** to choose **Auto-detect**, **German**, or **English**, open a saved video, or cancel transcription. To process an imported video, close the options and select **About**. Chrome for Android requires the phone’s screen recorder. Safari on iOS 27 exposes browser screen sharing. [Browser compatibility](https://web-platform-dx.github.io/web-features-explorer/features/screen-capture/) · [iPhone screen recording](https://support.apple.com/en-ie/102653) · [Android screen recording](https://support.google.com/android/answer/9075928?hl=en).

## Use your own API keys on your computer

The public GitHub Pages site uses local Whisper for both transcription and translation. The optional local companion serves the same page and uses only the credentials configured by the person running it. Each user runs their own copy under their own computer account. Transcription runs in the browser in both modes. The companion sends German transcript text to the configured cloud providers. Recordings and raw audio stay on the device.

1. Generate a key for any provider you want to use. A single key is enough to start. For Google, enable Cloud Translation Basic on a billing-enabled project and restrict the key to the Cloud Translation API. For Azure, choose an **F0** Translator resource. [Google setup](https://docs.cloud.google.com/translate/docs/setup) · [Google key restrictions](https://docs.cloud.google.com/docs/authentication/api-keys) · [DeepL keys](https://support.deepl.com/hc/en-us/articles/360020695820-API-key-for-DeepL-API) · [Azure keys](https://learn.microsoft.com/en-us/azure/ai-services/translator/how-to-create-translator-resource).
2. In Windows, search for **Edit environment variables for your account**. Under **User variables**, add the matching variable and paste its value. Each person's Windows account can have different values.

   | Provider | User environment variable |
   | --- | --- |
   | Google Cloud Translation Basic | `GOOGLE_TRANSLATE_API_KEY` |
   | DeepL API Developer | `DEEPL_API_DEVELOPER_KEY` |
   | Existing DeepL API Free account | `DEEPL_API_FREE_KEY` |
   | Microsoft Azure Translator F0 | `AZURE_TRANSLATOR_KEY` and, for regional resources, `AZURE_TRANSLATOR_REGION` |

3. With Node.js 22 or newer installed, double-click **start-local.cmd** from File Explorer. It opens [the local page](http://127.0.0.1:8787/) and lists the providers whose keys it loaded. Keep its window open and select **About** on the page to transcribe. The window reports which provider handled the translation or whether the app fell back to Whisper. Restart the launcher after changing any keys. If you prefer a terminal, open a fresh one and run `node translation-server.mjs` from the repository directory.

| Order | Provider | Included character allowance |
| --- | --- | --- |
| 1 | Google Cloud Translation Basic | First 500,000 characters per month credited. A billing-enabled project is required. [Pricing](https://cloud.google.com/products/translate/pricing) · [Setup](https://docs.cloud.google.com/translate/docs/setup) |
| 2 | DeepL | Existing API Free accounts receive 500,000 per month. The current Developer plan includes 1,000,000 total, which does not renew. [DeepL plans](https://support.deepl.com/hc/en-us/articles/360021200939-DeepL-API-plans) |
| 3 | Microsoft Azure Translator F0 | 2,000,000 characters per month. [Azure pricing](https://azure.microsoft.com/en-us/pricing/details/translator/) |

The companion skips providers without keys or remaining allowance and falls through when a provider rejects a request or becomes unavailable. Whisper handles translation locally when every cloud option is unavailable. The companion persists character counts in `.google-2.0/translation-usage.json` in your user folder. Its monthly counters reset at the start of the month in Pacific Time, in line with Google Cloud’s billing calendar. The DeepL Developer counter carries over. These counters cover this companion’s requests only. If you share a billing account or have already used part of an allowance elsewhere, lower this app’s cap with `GOOGLE_TRANSLATE_CHARACTER_LIMIT`, `DEEPL_CHARACTER_LIMIT`, or `AZURE_TRANSLATOR_CHARACTER_LIMIT`. [Google Cloud billing intervals](https://docs.cloud.google.com/billing/docs/how-to/pricing-table).

Choose the local-only public page for material you need to keep on-device. In particular, DeepL’s Developer terms allow retention of submitted text. [DeepL terms](https://www.deepl.com/en/pro-license).

## Local model and development

Live transcription processes segments of about 6–12 seconds plus inference time. The first run downloads roughly 100 MB of Whisper assets and runtime from Hugging Face and jsDelivr. Saved MP4 and MOV imports use Mediabunny to extract audio when supported. Recordings and captions remain in memory. Save anything you want to keep before reloading or replacing the recording.

Run `node --test translation-server.test.mjs` to check quota rollover, fallback, and companion request handling. For local-only development, run `python -m http.server 8000` and open `http://localhost:8000`. GitHub Pages publishes the static files from the root of `main`. [GitHub Pages publishing settings](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site).
