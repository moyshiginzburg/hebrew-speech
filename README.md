# ✍️ Speech-to-Text

[**🌐 Click here to access the app**](https://moyshiginzburg.github.io/speech-to-text/)

An advanced speech-to-text system, enabling real-time dictation and audio file transcription via the browser, with an emphasis on the Hebrew language.
The application runs directly without installation and is completely secure - your API keys are saved locally on your browser only.

## ✨ Main Features

- **Continuous Real-Time Dictation:** Simply click the microphone and start speaking.
- **File Transcription (Upload):** Support for uploading audio and video files (MP3, WAV, M4A, OGG, etc.) for automatic transcription.
- **Support for A Variety of Leading Transcription Engines:**
  - ⚡ **ElevenLabs** (Scribe v2 Realtime) - Next-generation speech recognition, extremely fast and accurate (Requires API Key).
  - 🎯 **Deepgram** (Nova-3) - A fast and accurate real-time alternative (Requires API Key).
  - 🔍 **Google Web Speech API** - Free, works only in the Chrome browser.
  - 🇮🇱 **ivrit.ai** (Whisper) - Transcription based on a Whisper model trained specifically for Hebrew (Files only, requires Token in HuggingFace).
  - 🤖 **OpenAI** (Whisper-1) - Reliable multilingual voice recognition from OpenAI (Files only).
  - ☁️ **Azure Speech-to-Text** - Microsoft Azure speech recognition service, high accuracy and multi-language support (Files only, requires API Key + Azure Region).
  - ✨ **Gemini** (Google AI) - Transcription using Google's Gemini language model, including punctuation and line breaks (Files only, requires API Key).
  - 🌊 **Local Hebrew** (zipformer2-66m-streaming-he, ivrit.ai) - A small Hebrew model that runs entirely in the browser: live dictation and files, no API key, audio never leaves the device. The model (~72MB) is downloaded once from Hugging Face and cached. Accuracy is close to the large ivrit.ai Whisper models.
- **Built for non-technical users:** One big microphone button, one "transcribe a file" button, large text and plain-Hebrew messages. The engine and API keys are chosen once in a short first-visit question ("free, on my computer" or "in the cloud") and are otherwise hidden behind a single "החלפה" link. The transcript is editable and survives a page refresh.
- **Text-to-Speech:** A second, equal tab reads text aloud with Gemini, ElevenLabs, OpenAI or Azure (API key required), with voice and speed choices and an option to save the audio.
- **Offline version (no internet at all):** A link at the bottom of the page ("יש לכם מחשב בלי אינטרנט?") downloads one self-contained HTML file (~80MB) with the on-device model built in. Copy it to a computer with no internet and double-click it (Chrome or Edge); it transcribes from the microphone or files with no network access.
- **Quick Copy and Download:** One click to copy the text or download it as a text file to your computer.

## 🚀 How to Get Started?

1. Go to the [**App Hosted on GitHub Pages**](https://moyshiginzburg.github.io/speech-to-text/).
2. On the first visit, choose **"חינם, במחשב שלי"** (free, on-device, no key) or **"בענן"** (pick a provider and paste its API key; the key is stored only in your browser).
3. Press the big microphone and speak, or press **"יש לי הקלטה — לתמלל קובץ"** to transcribe a file.
4. Use the buttons under the text to copy, save, read aloud or clear it. To change the engine later, press **"החלפה"** at the bottom.

## 🛠️ Technologies and Structure
The application is lightweight, with no heavy third-party dependencies, built entirely using:
- **Vanilla Web Technologies:** A single `index.html` (HTML, CSS, plain JavaScript, no build step). The only external library is onnxruntime-web, loaded from a CDN by the on-device engine.
- **Web Audio API & WebSockets:** Capturing audio at the bit level through the microphone and transmitting it directly for transcription via live streaming with WebSockets for optimal performance (ElevenLabs and Deepgram).
- **On-device Hebrew engine:** `zipformer-worker.js` is a Web Worker that runs the model with [onnxruntime-web](https://onnxruntime.ai/) (WASM): it resamples the audio to 16 kHz, computes Kaldi-style fbank features, runs the streaming encoder in 1.28-second chunks, and decodes text with greedy transducer search. `index.html` sends it microphone audio (through an AudioWorklet) or a decoded file, and shows the text it returns.
- **Responsive Design:** A clean, meticulously designed responsive experience with full support for mobile and wide screens.

---
*This project was created to provide a high-quality, accessible, and fast solution for all needs regarding voice typing and audio transcription to Hebrew and other languages.*

## 📦 Offline file and finishing a change

The offline file is built by `tools/build_offline.py` from `index.html` and `zipformer-worker.js` (it downloads onnxruntime-web and the model once into `temp_cache/offline-build/`, then embeds them). It is published as the asset `speech-to-text-offline.html` of the GitHub Release tagged `offline`, which the page links to.

Pushing to `main` deploys the site (GitHub Pages). After any change to `index.html` or `zipformer-worker.js`, also rebuild and re-upload the offline file:

```bash
python3 tools/build_offline.py
gh release upload offline temp_cache/speech-to-text-offline.html --clobber
```

## 🙏 Credits

- The local Hebrew model [zipformer2-66m-streaming-he](https://huggingface.co/thewh1teagle/zipformer2-66m-streaming-he) was developed by Yakov Kolani and trained on [ivrit.ai](https://www.ivrit.ai) data (CC-BY-4.0). It is loaded from the [ivrit-ai mirror](https://huggingface.co/ivrit-ai/zipformer2-66m-streaming-he).

## 📄 License

This project is licensed under the GNU Affero General Public License v3.0 - see the [LICENSE](LICENSE) file for details.
