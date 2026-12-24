# ✍️ Hebrew Speech

[**🌐 Click here to access the app**](https://moyshiginzburg.github.io/hebrew-speech/)

An advanced speech-to-text system, enabling real-time dictation and audio file transcription via the browser, with an emphasis on the Hebrew language.
The application runs directly without installation and is completely secure - your API keys are saved locally on your browser only.

## ✨ Main Features

- **Continuous Real-Time Dictation:** Simply click the microphone and start speaking.
- **File Transcription (Upload):** Support for uploading audio and video files (MP3, WAV, M4A, OGG, etc.) for automatic transcription.
- **Transcription engines (deliberately few):**
  - 🌊 **On my device** ("המכשיר שלי"; zipformer2-66m-streaming-he, ivrit.ai) - The default. A small Hebrew model that runs entirely in the browser: live dictation and files, no API key, audio never leaves the device. The model (~72MB) is downloaded once from Hugging Face and saved in the browser; on later visits the progress bar says "מכין את מנוע התמלול" (loading the saved files into memory) instead of "מוריד". Once an on-device engine has worked, the page asks the browser to keep its saved data (`navigator.storage.persist()`: silent in Chrome, Edge and Safari, a one-time question in Firefox) so it is not erased when the device runs low on space.
  - ⚡ **ElevenLabs** (Scribe v3 / Scribe v3 Live) - Paid, the most accurate in Hebrew. Live dictation and files (API key required).
  - 🆓 **Groq** (Whisper large-v3) - Free tier (about 8 hours of audio a day, no credit card). Files only (API key required). The page decodes the file and sends it in ~30-second pieces cut at pauses, because Whisper silently skips sentences in long recordings; this also removes the 25MB upload limit.
- **Built for non-technical users:** One big microphone button, one "transcribe a file" button, large text and plain-Hebrew messages. The engine and API keys are chosen once in a short first-visit question ("free, on my device" or "in the cloud") and are otherwise hidden behind a single "החלפה" link. Each cloud provider shows short step-by-step instructions for getting a key, and a pasted key is checked with the provider before it is saved ("✓ המפתח עובד" or a clear error). Each provider keeps its own saved key; picking a provider that already has one re-checks it and switches at once, with no key screen. A small "להכניס מפתח אחר" link under it replaces the key, and a saved key that stopped working opens an empty key screen with an explanation. The key screen (always with the get-a-key steps) also has a quiet "למחוק את המפתח השמור" link that asks once before deleting; a tab that used that key goes back to the free on-device engine. The transcript is editable and survives a page refresh.
- **Privacy note:** Under the engine line, each tab says in plain Hebrew whether the current choice is on-device (nothing leaves the device) or cloud (sent only to the named company), and that the site's developer gets no usage information at all. The site has no analytics; keep the note true when adding any outside request. The offline files show one line instead: everything stays on this computer, even when it is connected to the internet.
- **Text-to-Speech:** A second, equal tab reads text aloud. The default is 🏠 **On my device** (free, no key, the text never leaves the device): a female voice (Piper "noa") or a male voice (tiny-voca-he), downloaded once (~100MB for the female voice, ~42MB for the male one) and cached. Cloud options: ElevenLabs (Eleven v4, paid, the voices of the user's own account) or Gemini (Gemini 3.8 Flash TTS, has a free tier). Voice choice, speed choice (on-device and Gemini) and an option to save the audio.
- **Offline versions (no internet at all):** A link at the bottom of each tab ("יש לכם מחשב בלי אינטרנט?") downloads one self-contained HTML file with the on-device models built in: transcription (~80MB) or reading aloud with both voices (~150MB). Copy it to a computer with no internet and double-click it (Chrome or Edge); it works with no network access.
- **Quick Copy and Download:** One click to copy the text. "שמירה" asks how to save: plain text (exactly what is on screen) or subtitles with times (a `.vtt` file with the time each line was said; works in YouTube, VLC and any text editor). For ElevenLabs files the subtitles are made by ElevenLabs itself, in the same request as the text and at no extra charge (up to two lines of 42 characters and 4 seconds each); for live dictation and the other engines the page makes them, one line per sentence. The times are recorded by every engine but never shown on screen; edits made on screen go into the plain text, while the subtitles keep the original transcription.
- **Previous transcripts:** The text stays in the browser after closing the site. "ניקוי" empties the box without losing anything: the text moves to "תמלולים קודמים" (shown only when there is something there), a history kept only in this browser, up to the last 50. Each entry can be brought back (the text on screen then moves to the history in its place) or deleted, and "למחוק את כל ההיסטוריה" at the top deletes everything; deleting asks for a second tap.
- **File names:** Saved files are named by kind, the first three words and the date and time, e.g. `תמלול - שלום ותודה שהסכמת - 12-12-2026 14-30.txt` or `הקראה - שלום מה שלומך - 12-12-2026 14-30.mp3` (speaker labels and marks are left out).
- **Who said what (ElevenLabs files):** ElevenLabs files are always sent with speaker detection. When two or more speakers are found, the text is shown as one paragraph per turn ("דובר 1: ...", "דובר 2: ..."; rename them by editing the text), and the subtitles mark each line's speaker. With one speaker the text looks as before.

## 🚀 How to Get Started?

1. Go to the [**App Hosted on GitHub Pages**](https://moyshiginzburg.github.io/hebrew-speech/).
2. On the first visit, choose **"חינם, במכשיר שלי"** (free, on-device, no key) or **"בענן"** (pick ElevenLabs or Groq, follow the short steps to get a key and paste it; the key is checked and stored only in your browser).
3. Press the big microphone and speak, or press **"יש לי הקלטה — לתמלל קובץ"** to transcribe a file.
4. Use the buttons under the text to copy, save, read aloud or clear it (cleared texts go to "תמלולים קודמים"). To change the engine later, press **"החלפה"** at the bottom.

## 🛠️ Technologies and Structure
The application is lightweight, with no heavy third-party dependencies, built entirely using:
- **Vanilla Web Technologies:** A single `index.html` (HTML, CSS, plain JavaScript, no build step). The only external library is onnxruntime-web, loaded from a CDN by the on-device engine.
- **Web Audio API & WebSockets:** One shared AudioWorklet captures raw microphone samples. The on-device engine gets them directly; for ElevenLabs live the page first gets a single-use token with the user's key, opens the realtime WebSocket, and streams the audio as 16 kHz PCM.
- **On-device Hebrew engine:** `zipformer-worker.js` is a Web Worker that runs the model with [onnxruntime-web](https://onnxruntime.ai/) (WASM): it resamples the audio to 16 kHz, computes Kaldi-style fbank features, runs the streaming encoder in 1.28-second chunks, and decodes text with greedy transducer search. `index.html` sends it microphone audio (through an AudioWorklet) or a decoded file, and shows the text it returns.
- **On-device reading aloud:** `tts-worker.js` is a Web Worker (onnxruntime-web, WASM, one thread): it turns numbers, times and percents into Hebrew words, splits the text into sentences, converts each one to stressed IPA with the renikud pronunciation model, runs the chosen voice model, and returns one WAV file. Only the chosen voice is downloaded; files are cached in the browser.
- **Responsive Design:** A clean, meticulously designed responsive experience with full support for mobile and wide screens.

---
*This project was created to provide a high-quality, accessible, and fast solution for all needs regarding voice typing and audio transcription to Hebrew and other languages.*

## 📦 Offline file and finishing a change

The two offline files are built by `tools/build_offline.py` from `index.html` and the workers (it downloads onnxruntime-web and the models once into `temp_cache/offline-build/`, then embeds them): `speech-to-text-offline.html` (transcription, from `zipformer-worker.js`) and `text-to-speech-offline.html` (reading aloud, from `tts-worker.js`). Both are published as assets of the GitHub Release tagged `offline`, which the page links to.

Pushing to `main` deploys the site (GitHub Pages). The offline files keep only the on-device engines (the build removes the tabs and cloud engines), so rebuild and re-upload them only after a change that reaches them: the workers, the on-device code in `index.html` (transcription, microphone, on-device reading), or the shared page parts they show (text boxes, buttons, messages, styles). Changes to cloud engines alone do not need a rebuild:

```bash
python3 tools/build_offline.py
gh release upload offline temp_cache/speech-to-text-offline.html temp_cache/text-to-speech-offline.html --clobber
```

## 🙏 Credits

- The local Hebrew model [zipformer2-66m-streaming-he](https://huggingface.co/thewh1teagle/zipformer2-66m-streaming-he) was developed by Yakov Kolani and trained on [ivrit.ai](https://www.ivrit.ai) data (CC-BY-4.0). It is loaded from the [ivrit-ai mirror](https://huggingface.co/ivrit-ai/zipformer2-66m-streaming-he).
- Female reading voice: [piper-he-noa](https://huggingface.co/thewh1teagle/piper-he-noa) by thewh1teagle (CC-BY-4.0), a [Piper](https://github.com/OHF-Voice/piper1-gpl) voice.
- Male reading voice: [tiny-voca-he](https://github.com/buzagloidan/tiny-voca-he) by Idan Buzaglo (weights CC-BY-4.0, code Apache-2.0), a Hebrew port of [tiny-voca](https://github.com/n4ze3m/tiny-voca) by Muhammed Nazeem, trained on [ivrit.ai](https://www.ivrit.ai) crowd-recital speech. Its IPA tokenizer is ported in `tts-worker.js`.
- Hebrew pronunciation (G2P): [renikud](https://huggingface.co/renikud/renikud) by Maxim Melichov, Yakov Kolani and Morris Alper (CC-BY-4.0); its ONNX inference is ported in `tts-worker.js`.

## 📄 License

This project is licensed under the GNU Affero General Public License v3.0 - see the [LICENSE](LICENSE) file for details.
