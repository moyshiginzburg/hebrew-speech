# Changelog

## 2026-12-26 (offline files: clearer line about the site)

### Changed
- The small line at the bottom of both offline files now starts with "עדכונים"
  and ends with "באתר", instead of starting with "גרסה חדשה יותר", which sounded
  as if a file downloaded today was already outdated. No version date is shown,
  on purpose: it cannot be checked without internet, and an old date would make a
  working file look abandoned. Both offline files rebuilt.

## 2026-12-26 (last word no longer cut on the device)

### Fixed
- On-device transcription could cut the last word when a recording ended right
  after it ("איש" instead of "אישיות"). The worker only filled up the last
  1.28-second chunk, so the silence after the speech was anything from 0.03 to
  1.3 seconds, depending on the recording's length. It now always adds 1.5
  seconds of silence first, as in the model card's usage example. Offline
  transcription file rebuilt.
- Stopping a dictation dropped the last samples of the microphone (up to 0.1
  second) in both live engines. They are now sent before the recording is
  finished.

## 2026-12-25 (ready-made subtitles from ElevenLabs)

### Changed
- ElevenLabs files: the subtitles are now the ones ElevenLabs makes itself
  (`additional_formats: srt`, its default rules), requested together with the
  text and kept until "שמירה" -> "כתוביות עם זמנים". Before, the page cut them from
  the word times and could show one subtitle for 12 seconds in a 91-character
  line; now at most two lines of 42 characters and 4 seconds. The buttons, the
  text on screen and the speaker marks are unchanged.
- Sound tags such as "(laughter)" are now turned off in the request itself, so they
  appear neither in the text nor in the subtitles.
- Measured on the same 174-second recording: the same charge with and without the
  subtitles (193 credits, $0.0193).
- Live dictation, Groq and the on-device engine still use the page's own cutting,
  so the offline files do not change.

## 2026-12-25 (privacy note)

### Added
- A plain-Hebrew privacy note under the engine line in both tabs. It follows the
  current choice: on-device ("בחרתם: במכשיר שלי, לא בענן", nothing leaves the
  device) or cloud ("בחרתם: בענן, דרך ...", sent only to that company), and says
  the site's developer cannot know who used it, for what, or how many people did.
- The offline files show one line instead of that note: everything stays on this
  computer and nothing is sent, even when it is connected to the internet. Both
  files rebuilt.

## 2026-12-13 (honest loading message, one word for the engines)

### Fixed
- Every visit showed "מוריד את מנוע התמלול (רק בפעם הראשונה)" / "מוריד את הקול
  (רק בפעם הראשונה)", even when the files were already saved and nothing was
  downloaded (loading the saved files into memory also reports progress). The
  workers now check Cache Storage first: "מוריד ... (רק בפעם הראשונה)" appears
  only on a real download, otherwise "מכין את מנוע התמלול: N%" /
  "מכין את מנוע ההקראה: N%".

### Added
- After an on-device engine works, the page calls `navigator.storage.persist()`
  so the browser keeps the saved engines, keys and history when the device is
  low on space (silent in Chrome, Edge and Safari; Firefox asks once). On
  iPhone this is not documented to lift Safari's 7-day rule for sites not
  opened in a week.

### Changed
- One word for the downloaded part in both tabs: "מנוע התמלול" / "מנוע ההקראה"
  (was "מנוע התמלול" vs. "הקול"). The first-visit choice for transcription now
  also says how much is downloaded the first time (about 70MB).
- "מחשב" became "מכשיר" wherever it meant the user's own device ("חינם, במכשיר
  שלי", "המכשיר שלי (חינם)", error messages), since the site is used on phones as well as computers.
  The offline-file lines still say "מחשב", because they are about a computer.
- Both offline files rebuilt.

## 2026-12-12 (readable file names)

### Changed
- Saved files are named "kind - first three words - date time", e.g.
  `תמלול - שלום ותודה שהסכמת - 12-12-2026 14-30.txt` / `.vtt` and
  `הקראה - שלום מה שלומך - 12-12-2026 14-30.mp3` / `.wav` (was
  `תמלול-12-12-2026.txt` and `הקראה-<timestamp>.mp3`). Speaker labels
  ("דובר 1:") and all marks that are not letters or digits are dropped; with
  no words the name is "kind - date time". The reading-aloud name uses the
  text that was actually read, even if the box was edited afterwards.
- Both offline files rebuilt.

## 2026-12-12 (history of previous transcripts)

### Added
- The "מחיקה" button is now "ניקוי" (🧹) and no longer asks for confirmation:
  the text is not deleted but moved, with its subtitle times, to "תמלולים
  קודמים", a history kept only in this browser (localStorage `stt_history`,
  newest first, at most 50; the oldest are dropped if the browser's storage
  is full). The link appears only when the history is not empty and shows how
  many entries it holds.
- Each entry shows date, time and the start of the text, with "להחזיר" (the
  text on screen, if any, moves to the history in its place, so nothing is
  lost) and "למחוק". "למחוק את כל ההיסטוריה" is at the top of the list so it
  is reachable even when the list is long. Deleting needs a second tap on the
  same button within 4 s (no browser pop-up).
- The "תמלולים קודמים" link has an arrow: ◂ when the list is closed, ▾ when
  open; the whole line opens and closes it.
- The save box's buttons are plain words now: "טקסט רגיל" and "כתוביות עם
  זמנים" (no icons, no "VTT"; the file is still a .vtt).
- Offline transcription file rebuilt.

## 2026-12-12 (subtitles with times, speakers in ElevenLabs files)

### Added
- "שמירה" now opens a small "איך לשמור?" box: "טקסט רגיל" (exactly the text on
  screen, as before) or "כתוביות עם זמנים (VTT)". Times are never shown on
  screen.
- Every engine records when each piece of text was said: ElevenLabs files
  (word times), ElevenLabs live (`include_timestamps`, the timed copy of each
  committed phrase), Groq (`verbose_json` segments, shifted by each ~30 s
  piece's offset) and the on-device engine (the worker now sends each final
  segment with the times of its first and last token). Cues are cut at the end
  of a sentence, at a comma once long (60 chars / 6 s), at a speaker change, or
  at 90 chars; cues of punctuation only are glued to the previous one. Times
  are saved with the text (localStorage `stt_cues`) and cleared by "מחיקה".
  Each recording/file is a session placed after the previous one on the
  subtitle timeline. Edits on screen do not change the subtitles.
- ElevenLabs files are always sent with `diarize=true`. With two or more
  speakers the text is shown as one paragraph per turn ("דובר 1: ...") and the
  VTT uses `<v דובר 1>` voice tags; with one speaker nothing changes on screen.
- Decided against automatic paragraphs other than at a speaker change: a
  measurement of pauses in 10 Hebrew recordings showed no reliable rule
  (pauses over 2 s: 0-0.5 per minute; over 1 s: 0-4 per minute, varying by
  speaker), and code cannot tell where the topic changes.
- Groq replies are cleaned of invisible right-to-left direction marks
  (U+202A-202E, U+2066-2069) that Whisper adds to Hebrew; they ended up in
  copied text and subtitles.
- Offline transcription file rebuilt (worker and save box changed).
- Decided against on-device speaker detection. Tested pyannote 3.1,
  community-1 (rebuilt from open parts) and sherpa-onnx models on 5 synthetic
  Hebrew conversations with exact labels, plus browser timing on an old
  laptop (i5-3210M, onnxruntime-web 1 thread). Full community-1 adds ~15 min
  per 5 min of audio; a faster variant (~6 min) merged two similar male
  voices into one. ElevenLabs made almost no mistakes on the same tests.
  Note: ivrit-ai/pyannote-segmentation-3.0 has the same weights as the
  original pyannote segmentation-3.0 (not Hebrew-tuned).

## 2026-12-11 (saved keys: one tap to switch provider)

### Changed
- In both setup dialogs, picking a cloud company that already has a saved key
  no longer opens the key screen: the page re-checks the saved key with the
  company ("⏳ בודק את המפתח השמור..." on that button) and switches to it at
  once. Each company keeps its own key, so switching back and forth never
  asks for a key again.
- If the saved key fails the check, an empty key screen opens with the reason
  ("המפתח השמור כבר לא עובד..." or no internet).
- To replace a working key, a small "להכניס מפתח אחר" link appears under each
  company that has a saved key. The key screen now always opens empty (it no
  longer shows the old key as dots).
- A saved key can be deleted: the key screen of a company with a saved key
  has a quiet "למחוק את המפתח השמור" link at the bottom, which asks once in
  place ("כן, למחוק" / "ביטול", no browser pop-up). A tab whose engine used
  that key (an ElevenLabs key serves both tabs) goes back to "המחשב שלי
  (חינם)", and a message says so.
- No offline rebuild needed: the offline files have no cloud engines.

## 2026-12-11 (link to the site in the offline files)

### Added
- Both offline files show a small grey line at the bottom pointing to the
  live site (address shown as text, since a click does nothing offline):
  transcription file - "גרסה חדשה יותר, תמלול בענן וגם הקראת טקסט בקול",
  reading file - "גרסה חדשה יותר, הקראה בענן וגם תמלול דיבור לטקסט".
  No version date, on purpose: a date alone cannot tell whether a newer
  version exists and may make an up-to-date file look old.
- Offline files rebuilt and re-uploaded to the `offline` release.

## 2026-12-11 (renamed to hebrew-speech)

### Changed
- Repository and folder renamed from `speech-to-text` to `hebrew-speech`,
  because the page now also reads text aloud. The site moved to
  https://moyshiginzburg.github.io/hebrew-speech/ (the old Pages address
  is not redirected). Offline-file links, README and repo description updated.
  Saved keys and cached models are kept (same origin).

## 2026-12-11 (on-device reading aloud)

### Added
- Text to speech "המחשב שלי (חינם)" — the new default and first choice: runs
  entirely in the browser (`tts-worker.js`, onnxruntime-web, one thread), no
  key, the text never leaves the device. Two voices: "קול אישה" (Piper
  piper-he-noa, ~77MB) and "קול גבר" (tiny-voca-he, ~21MB); both use the
  renikud pronunciation model (~21MB). Only the chosen voice is downloaded,
  once, then cached. Numbers, times, percents and a few acronyms are read as
  Hebrew words; long texts are read sentence by sentence and joined into one
  WAV file. Speed buttons work with it.
- Chosen after a comparison of the available Hebrew models (BlueTTS, Piper
  noa/saspeech, tiny-voca-he, israwave, Mamre, Zonos, F5, HebTTS) for browser
  fit, size, speed, licence and accuracy (round-trip with ElevenLabs Scribe:
  2 wrong words of 78 for both voices). BlueTTS sounded best but is too slow
  and large for a normal laptop in the browser.
- A second offline file, `text-to-speech-offline.html` (~150MB, both voices),
  built by `tools/build_offline.py` and linked from the reading-aloud tab.
- Small credit line for the voices and the pronunciation model (CC-BY-4.0).

### Changed
- `tools/build_offline.py` builds both offline files (shared helpers).
- The reading-aloud setup dialog now works like the transcription one:
  first "חינם, במחשב שלי" (recommended) or "בענן", then the two cloud
  companies (ElevenLabs, Gemini), then the key. Pressing stop while a reading is
  still being prepared drops that reading.

### Known limits
- Numbers are read in the feminine counting form ("שלוש ימים").
- The small pronunciation model sometimes misreads names (אתי -> "איתי").

## 2026-12-11 (Groq in pieces)

### Changed
- Groq transcription now decodes the file in the browser and sends it in
  pieces of about 30 seconds, each cut at the quietest moment between 25 and
  35 seconds. Sent whole, Whisper silently skipped whole sentences (3 of them
  in a 6-minute test); in pieces it skipped none and made fewer misleading
  errors. The user still just uploads one file and sees one progress bar.
- When the free tier's per-minute limit is hit, the page waits as long as Groq
  asks and retries; the daily limit gives a clear Hebrew message.
- The 25 MB file limit for Groq is gone (pieces are small); tested with a
  35-minute, 63 MB file.
- Groq's description no longer says it is less accurate than the on-device
  engine.
- README: the offline file needs a rebuild only when a change reaches the
  on-device part of the page, not after cloud-only changes.

## 2026-12-11 (cloud providers)

### Changed
- The cloud list is now short on purpose: ElevenLabs first (paid, most
  accurate) and Groq second (free tier). Text to speech: ElevenLabs first,
  Gemini second (free tier).
- ElevenLabs speech to text rewritten to the current API: files go to
  `/v1/speech-to-text` with `scribe_v3` (the old `/v1/scribe` address no
  longer exists); live dictation gets a single-use token, opens
  `/v1/speech-to-text/realtime` with `scribe_v3_live`, and streams 16 kHz PCM
  (it used to send the raw key and WebM chunks, which the API rejects).
- ElevenLabs text to speech uses `eleven_v4` (the old `eleven_multilingual_v2`
  does not support Hebrew) and the voices of the user's own account, loaded
  when the key is checked (the old hard-coded voice IDs were legacy voices).
  Eleven v4 has no speed setting, so the speed buttons are hidden for it.
- Gemini text to speech uses `gemini-3.8-flash-tts` (WAV output) instead of
  the old 2.5 preview models; the quality and style options were removed.
- The microphone capture is shared by the on-device engine and ElevenLabs.

### Added
- Groq (Whisper large-v3) for file transcription, with a clear message for
  files over the 25 MB free-tier limit.
- Short step-by-step "how to get a key" instructions for each provider, and a
  key check with the provider before the key is saved. The check needs exactly
  the permission the feature uses (ElevenLabs transcription: a realtime token;
  ElevenLabs reading aloud: the voice list), so a key limited to transcription
  is accepted for transcription.

### Removed
- Deepgram, OpenAI, Ivrit.ai (its API address does not exist), Azure (its
  default region had no Speech endpoint) and Chrome Web Speech from speech to
  text; OpenAI (all its speech models shut down on 2027-01-06) and Azure from
  text to speech.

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
