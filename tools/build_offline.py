"""
build_offline.py — builds the two "no internet" versions of the page.

PURPOSE
  Produces two self-contained HTML files that run on a computer with no
  internet at all, straight from disk (file://) in Chrome or Edge:
    - temp_cache/speech-to-text-offline.html (~80MB): Hebrew transcription
      with the on-device model (zipformer-worker.js).
    - temp_cache/text-to-speech-offline.html (~160MB): Hebrew reading aloud
      with both on-device voices (tts-worker.js: female Piper "noa", male
      tiny-voca) and the renikud pronunciation model.
  The site links to both files from a GitHub Release so people can download
  them on a connected computer and carry them over.

HOW IT WORKS
  1. Reads index.html and the worker from the repo (run from the repo root).
     The model URLs/revisions and the onnxruntime-web version are taken from
     the worker, so an offline file always matches the live site.
  2. Downloads (once, cached in temp_cache/offline-build/) the onnxruntime-web
     bundle + WASM binary and the model files.
  3. Patches a copy of the page down to one feature with the on-device engine
     only (no tabs, cloud engines or web fonts). The worker is created from an
     embedded blob and gets the runtime and model files from embedded data
     instead of downloading them.
  4. Embeds every binary as a gzip+base64 <script type="application/octet-stream">
     block, unpacked in the browser with DecompressionStream.

USAGE
  python3 tools/build_offline.py
  gh release upload offline temp_cache/speech-to-text-offline.html temp_cache/text-to-speech-offline.html --clobber
"""
import base64
import gzip
import re
import urllib.request
from pathlib import Path

ROOT = Path.cwd()
CACHE = ROOT / "temp_cache" / "offline-build"
PAGE = (ROOT / "index.html").read_text(encoding="utf8")


def fetch(url):
    """Download a file once into the cache folder and return its bytes."""
    path = CACHE / re.sub(r"[^\w.-]", "_", url.split("//", 1)[1])
    if not path.exists():
        print("downloading", url)
        path.parent.mkdir(parents=True, exist_ok=True)
        with urllib.request.urlopen(url) as r:
            path.write_bytes(r.read())
    return path.read_bytes()


def rep(s, old, new):
    """Replace exactly one occurrence, so a changed source fails loudly."""
    assert s.count(old) == 1, f"pattern not found once: {old[:70]!r}"
    return s.replace(old, new)


def runtime_sources(worker):
    """name -> URL of the onnxruntime-web files the worker loads from the CDN."""
    ort_dist = re.search(r"const ORT_DIST = '([^']+)'", worker).group(1)
    return {"ort": ort_dist + "ort.wasm.bundle.min.mjs", "wasm": ort_dist + "ort-wasm-simd-threaded.wasm"}


# Unpacks the embedded blocks in the page; shared by both offline files.
OFFLINE_JS = """
/* Offline build: the models, onnxruntime-web and the worker are embedded in
   this file as base64 <script> blocks (binaries gzipped) and unpacked here. */
function offlineB64(name) { return document.querySelector(`script[data-name="${name}"]`).textContent; }
async function offlineBytes(name) {
  const res = await fetch('data:application/octet-stream;base64,' + offlineB64(name));
  return new Response(res.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}
function offlineWorkerUrl() {
  const bin = atob(offlineB64('worker')), bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return URL.createObjectURL(new Blob([bytes], { type:'text/javascript' }));
}
async function offlinePayload() {
  const files = {};
  for (const n of OFFLINE_FILES) files[n] = await offlineBytes(n);
  return { files, ort: await offlineBytes('ort'), wasm: await offlineBytes('wasm') };
}
"""


SITE = "moyshiginzburg.github.io/hebrew-speech"


def common_page_patches(html, title, site_line):
    """Patches both offline pages need: no web fonts, own title, mic worklet
    from data: URL, and a small grey line pointing to the live site (the
    address is shown as text, since a click does nothing without internet)."""
    html = rep(html, '<link href="https://fonts.googleapis.com/css2?family=Rubik:wght@400;500;700&display=swap" rel="stylesheet">\n', "")
    html = rep(html, '<link rel="preconnect" href="https://fonts.googleapis.com">\n', "")
    html = rep(html, '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>\n', "")
    html = rep(html, "<title>דיבור לטקסט · טקסט לדיבור</title>", f"<title>{title}</title>")
    # file:// pages cannot load the microphone AudioWorklet from a blob: URL.
    html = rep(html, "await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([code], { type:'application/javascript' })));",
               "await ctx.audioWorklet.addModule('data:text/javascript;base64,' + btoa(code));")
    html = rep(html, '  <div class="credit" dir="ltr"><a href="mailto:',
               f'  <div class="credit">{site_line}: <a href="https://{SITE}/" dir="ltr">{SITE}</a></div>\n'
               '  <div class="credit" dir="ltr"><a href="mailto:')
    return html


def add_privacy_line(html, note_id, what):
    """Show a one-line privacy promise in place of the site's longer note
    (which is about choosing between device and cloud, and is hidden here)."""
    note = f'<div id="{note_id}" class="engine-line privacy"></div>\n'
    return rep(html, note, note +
               f'    <div class="hist-line privacy">🔒 הכול נשאר במחשב הזה. {what} לא נשלחים לאף אחד, גם אם המחשב מחובר לאינטרנט.</div>\n')


def embed(html, worker, sources, out):
    """Append the binaries and the worker as data blocks, write the file."""
    blobs = "".join(
        f'<script type="application/octet-stream" data-name="{name}">'
        f'{base64.b64encode(gzip.compress(fetch(url), 6)).decode()}</script>\n'
        for name, url in sources.items())
    blobs += (f'<script type="application/octet-stream" data-name="worker">'
              f'{base64.b64encode(worker.encode()).decode()}</script>\n')
    html = rep(html, "</body>", blobs + "</body>")
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(html, encoding="utf8")
    print(f"built {out} ({out.stat().st_size / 1e6:.1f} MB)")


def build_speech_to_text():
    """Transcription only, with the zipformer worker."""
    worker = (ROOT / "zipformer-worker.js").read_text(encoding="utf8")
    model_base = "https://huggingface.co/{}/resolve/{}/".format(
        re.search(r"const REPO = '([^']+)'", worker).group(1),
        re.search(r"const REVISION = '([^']+)'", worker).group(1),
    )
    files = ["onnx/config.json", "onnx/tokens.txt", "sherpa-onnx/encoder.int8.onnx",
             "sherpa-onnx/decoder.int8.onnx", "sherpa-onnx/joiner.int8.onnx"]
    sources = {**runtime_sources(worker), **{p: model_base + p for p in files}}

    # Worker: take the runtime and model files from the init message.
    worker = rep(worker, "  ort = await import(ORT_URL);\n  ort.env.wasm.wasmPaths = ORT_DIST;\n",
                 "  ort = await import(URL.createObjectURL(new Blob([self.OFFLINE.ort], { type:'text/javascript' })));\n"
                 "  ort.env.wasm.wasmBinary = self.OFFLINE.wasm;\n")
    worker = rep(worker, "async function fetchCached(path, onBytes) {\n",
                 "async function fetchCached(path, onBytes) {\n"
                 "  if (self.OFFLINE) { const b = self.OFFLINE.files[path]; onBytes(b.byteLength); return b; }\n")
    worker = rep(worker, "if (msg.type === 'init') return init();",
                 "if (msg.type === 'init') { self.OFFLINE = msg.offline; return init(); }")

    # Page: on-device transcription only.
    html = common_page_patches(PAGE, "דיבור לטקסט — גרסה ללא אינטרנט",
                               "גרסה חדשה יותר, תמלול בענן וגם הקראת טקסט בקול")
    html = add_privacy_line(html, "sttPrivacy", "הקול והתמלול")
    html = rep(html, "let sttEngine = localStorage.getItem('el_engine');", "let sttEngine = 'zipformer';")
    html = rep(html, "</style>",
               "  .tabs, .engine-line, .actions .btn:nth-child(3) { display:none !important; }\n"
               "  .actions { grid-template-columns:repeat(3,1fr) !important; }\n</style>")
    html = rep(html, "התמלול במכשיר נכשל. בדקו שיש חיבור לאינטרנט (בפעם הראשונה) ונסו שוב.",
               "התמלול במכשיר נכשל. נסו לסגור ולפתוח מחדש את הקובץ.")
    html = rep(html, "(m.download ? 'מוריד את מנוע התמלול (רק בפעם הראשונה): ' : 'מכין את מנוע התמלול: ') + Math.round(m.pct) + '%'",
               "'מכין את מנוע התמלול...'")
    html = rep(html, "  zfWorker = new Worker('zipformer-worker.js', { type:'module' });\n",
               "  zfWorker = new Worker(offlineWorkerUrl());\n")
    html = rep(html, "    zfWorker.postMessage({ type:'init' });\n",
               "    setProgress(5, 'מכין את מנוע התמלול...');\n"
               "    offlinePayload().then((offline) => zfWorker.postMessage({ type:'init', offline }, [offline.wasm]))\n"
               "      .catch((err) => { reject(zfReported(err.message)); zfError(err.message); });\n")
    html = rep(html, "let zfWorker = null, zfReady = null, zfMic = null, zfFile = null;\n",
               "let zfWorker = null, zfReady = null, zfMic = null, zfFile = null;\n"
               f"const OFFLINE_FILES = {list(files)!r};\n" + OFFLINE_JS)
    embed(html, worker, sources, ROOT / "temp_cache" / "speech-to-text-offline.html")


def build_text_to_speech():
    """Reading aloud only, with the on-device tts worker and both voices."""
    worker = (ROOT / "tts-worker.js").read_text(encoding="utf8")
    files_block = re.search(r"const FILES = \{(.*?)\n\};", worker, re.S).group(1)
    model_urls = dict(re.findall(r"(\w+): \{ url: '([^']+)'", files_block))
    sources = {**runtime_sources(worker), **model_urls}

    # Worker: wait for the embedded files (sent by the page right after it
    # creates the worker) and use them instead of downloading.
    worker = rep(worker, "let currentId = null;",
                 "let currentId = null;\nlet offlineReady; self.OFFLINE_READY = new Promise((r) => { offlineReady = r; });")
    worker = rep(worker, "  if (!ort) {\n    ort = await import(ORT_URL);\n    ort.env.wasm.wasmPaths = ORT_DIST;\n",
                 "  await self.OFFLINE_READY;\n"
                 "  if (!ort) {\n    ort = await import(URL.createObjectURL(new Blob([self.OFFLINE.ort], { type:'text/javascript' })));\n"
                 "    ort.env.wasm.wasmBinary = self.OFFLINE.wasm;\n")
    worker = rep(worker, "async function fetchCached(key, onBytes) {\n",
                 "async function fetchCached(key, onBytes) {\n"
                 "  if (self.OFFLINE) { const b = self.OFFLINE.files[key]; onBytes(b.byteLength); return b; }\n")
    worker = rep(worker, "  if (msg.type !== 'speak') return;",
                 "  if (msg.type === 'offline') { self.OFFLINE = msg.offline; offlineReady(); return; }\n"
                 "  if (msg.type !== 'speak') return;")

    # Page: on-device reading only; the transcription part never starts.
    html = common_page_patches(PAGE, "טקסט לדיבור — גרסה ללא אינטרנט",
                               "גרסה חדשה יותר, הקראה בענן וגם תמלול דיבור לטקסט")
    html = add_privacy_line(html, "ttsPrivacy", "הטקסט וההקראה")
    html = rep(html, "let sttEngine = localStorage.getItem('el_engine');", "let sttEngine = 'zipformer';")
    html = rep(html, "let ttsEngine = TTS[localStorage.getItem('tts_engine')] ? localStorage.getItem('tts_engine') : 'local';",
               "let ttsEngine = 'local';")
    html = rep(html, "</style>",
               "  .tabs, .engine-line, #view-tts .text-title .link { display:none !important; }\n</style>")
    html = rep(html, "ההקראה במכשיר לא הצליחה. בדקו שיש חיבור לאינטרנט (בפעם הראשונה) ונסו שוב.",
               "ההקראה במכשיר לא הצליחה. נסו לסגור ולפתוח מחדש את הקובץ.")
    html = rep(html, "(m.stage === 'download' ? '⏳ מוריד את מנוע ההקראה (רק בפעם הראשונה): ' : '⏳ מכין את מנוע ההקראה: ') + Math.round(m.pct) + '%'",
               "'⏳ מכין את מנוע ההקראה...'")
    html = rep(html, "  if (!ttsWorker) ttsWorker = new Worker('tts-worker.js', { type:'module' });\n",
               "  if (!ttsWorker) {\n"
               "    const w = ttsWorker = new Worker(offlineWorkerUrl());\n"
               "    offlinePayload().then((offline) => w.postMessage({ type:'offline', offline }, [offline.wasm]))\n"
               "      .catch((err) => { console.error(err); showMsg(localTtsError(err), 'err'); resetTTSPlayUI(); });\n"
               "  }\n")
    html = rep(html, "let ttsWorker = null;\n",
               "let ttsWorker = null;\n"
               f"const OFFLINE_FILES = {list(model_urls)!r};\n" + OFFLINE_JS)
    html = rep(html, "renderTranscript('');\nrefreshTtsUI();\n", "renderTranscript('');\nrefreshTtsUI();\nsetTab('tts');\n")
    embed(html, worker, sources, ROOT / "temp_cache" / "text-to-speech-offline.html")


build_speech_to_text()
build_text_to_speech()
