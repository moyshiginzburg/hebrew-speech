# Changelog

## 2026-12-11 (credit)

### Added
- A small, faint "Built by Moyshi" credit (mailto link) at the bottom of the
  page, also in the offline file, matching the author's other projects.

## 2026-12-11 (offline version)

### Added
- `tools/build_offline.py`: builds one self-contained HTML file with the
  on-device model, onnxruntime-web and the worker embedded (gzip+base64),
  which runs from disk with no internet (on-device engine only). Published as
  a GitHub Release asset (tag `offline`).
- A small link at the bottom of the speech-to-text tab to download that file
  for computers without internet, with a short how-to message.
- `.gitignore` for `temp_cache/` and `local_data/`.

## 2026-12-11

### Changed
- Rewrote the whole page UI for non-technical users: two large equal tabs
  (speech to text / text to speech), one big microphone button and one
  "transcribe a file" button, big fonts, plain-Hebrew status and error
  messages instead of browser alerts, and four large buttons under the text
  (copy, save, read aloud, clear). Light/dark follows the system setting.
- Engine choice is now a short first-visit question: "free, on my computer"
  (on-device engine, default) or "in the cloud" (provider list, then paste a
  key with a link to where to get one). Changeable later via one "החלפה" link.
- Text to speech: provider and key are set in the same kind of dialog; speed
  is three buttons (slow / normal / fast); model quality and Gemini style
  moved into the provider dialog.
- The transcript is saved in localStorage, so a page refresh keeps it.

### Removed
- The "Local Whisper" (Transformers.js) engine, replaced by the on-device
  Hebrew engine, which is smaller, faster and more accurate for Hebrew.
- The sidebar, settings sheet, fake audio visualizer and theme toggle.

### Added
- New transcription engine "עברית מקומי" (local Hebrew): runs the ivrit.ai
  `zipformer2-66m-streaming-he` model (int8, ~72MB) inside the browser, for
  both live dictation and file transcription, with no API key. The model is
  downloaded once from Hugging Face at a pinned revision and kept in the
  browser's Cache Storage.
- `zipformer-worker.js`: Web Worker with the model runner (resampling,
  fbank features, streaming encoder, greedy transducer decoding, pause-based
  segmenting).
