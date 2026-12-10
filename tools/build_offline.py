"""
build_offline.py — builds the "no internet" version of the page.

PURPOSE
  Produces ONE self-contained HTML file (temp_cache/speech-to-text-offline.html,
  ~80MB) that transcribes Hebrew on a computer with no internet at all: the
  on-device model, onnxruntime-web and the worker code are embedded inside the
  file, and it runs straight from disk (file://) in Chrome or Edge. The site
  links to this file from a GitHub Release so people can download it on a
  connected computer and carry it over.

HOW IT WORKS
  1. Reads index.html and zipformer-worker.js from the repo (run from the repo
     root). The model revision and onnxruntime-web version are taken from the
     worker, so the offline file always matches the live site.
  2. Downloads (once, cached in temp_cache/offline-build/) the onnxruntime-web
     bundle + WASM binary and the model files.
  3. Patches a copy of the page: on-device engine only (no tabs, cloud engines,
     text-to-speech or web fonts), the worker is created from an embedded blob,
     and the model/runtime are passed to it from embedded data instead of
     being downloaded. The microphone AudioWorklet is loaded from a data: URL,
     because file:// pages cannot load it from a blob: URL.
  4. Embeds every binary as a gzip+base64 <script type="application/octet-stream">
     block, unpacked in the browser with DecompressionStream.

USAGE
  python3 tools/build_offline.py
  gh release upload offline temp_cache/speech-to-text-offline.html --clobber
"""
import base64
import gzip
import re
import urllib.request
from pathlib import Path

ROOT = Path.cwd()
CACHE = ROOT / "temp_cache" / "offline-build"
OUT = ROOT / "temp_cache" / "speech-to-text-offline.html"

html = (ROOT / "index.html").read_text(encoding="utf8")
worker = (ROOT / "zipformer-worker.js").read_text(encoding="utf8")
ort_dist = re.search(r"const ORT_DIST = '([^']+)'", worker).group(1)
model_base = "https://huggingface.co/{}/resolve/{}/".format(
    re.search(r"const REPO = '([^']+)'", worker).group(1),
    re.search(r"const REVISION = '([^']+)'", worker).group(1),
)

# name inside the offline file -> download URL
SOURCES = {
    "ort": ort_dist + "ort.wasm.bundle.min.mjs",
    "wasm": ort_dist + "ort-wasm-simd-threaded.wasm",
    **{p: model_base + p for p in (
        "onnx/config.json", "onnx/tokens.txt",
        "sherpa-onnx/encoder.int8.onnx", "sherpa-onnx/decoder.int8.onnx", "sherpa-onnx/joiner.int8.onnx",
    )},
}


def fetch(name, url):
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


# ── Worker: take the runtime and model files from the init message ──
worker = rep(worker, "  ort = await import(ORT_URL);\n  ort.env.wasm.wasmPaths = ORT_DIST;\n",
             "  ort = await import(URL.createObjectURL(new Blob([self.OFFLINE.ort], { type:'text/javascript' })));\n"
             "  ort.env.wasm.wasmBinary = self.OFFLINE.wasm;\n")
worker = rep(worker, "async function fetchCached(path, onBytes) {\n",
             "async function fetchCached(path, onBytes) {\n"
             "  if (self.OFFLINE) { const b = self.OFFLINE.files[path]; onBytes(b.byteLength); return b; }\n")
worker = rep(worker, "if (msg.type === 'init') return init();",
             "if (msg.type === 'init') { self.OFFLINE = msg.offline; return init(); }")

# ── Page: on-device engine only ──
html = rep(html, "let sttEngine = localStorage.getItem('el_engine');", "let sttEngine = 'zipformer';")
html = rep(html, '<link href="https://fonts.googleapis.com/css2?family=Rubik:wght@400;500;700&display=swap" rel="stylesheet">\n', "")
html = rep(html, '<link rel="preconnect" href="https://fonts.googleapis.com">\n', "")
html = rep(html, '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>\n', "")
html = rep(html, "</style>",
           "  .tabs, .engine-line, .actions .btn:nth-child(3) { display:none !important; }\n"
           "  .actions { grid-template-columns:repeat(3,1fr) !important; }\n</style>")
html = rep(html, "<title>דיבור לטקסט · טקסט לדיבור</title>", "<title>דיבור לטקסט — גרסה ללא אינטרנט</title>")
html = rep(html, "התמלול במחשב נכשל. בדקו שיש חיבור לאינטרנט (בפעם הראשונה) ונסו שוב.",
           "התמלול במחשב נכשל. נסו לסגור ולפתוח מחדש את הקובץ.")
html = rep(html, "`מוריד את מנוע התמלול (רק בפעם הראשונה): ${Math.round(m.pct)}%`", "'טוען את מנוע התמלול...'")
html = rep(html, "  zfWorker = new Worker('zipformer-worker.js', { type:'module' });\n",
           "  zfWorker = new Worker(offlineWorkerUrl());\n")
html = rep(html, "    zfWorker.postMessage({ type:'init' });\n",
           "    setProgress(5, 'טוען את מנוע התמלול...');\n"
           "    offlinePayload().then((offline) => zfWorker.postMessage({ type:'init', offline }, [offline.wasm]))\n"
           "      .catch((err) => { reject(zfReported(err.message)); zfError(err.message); });\n")
html = rep(html, "let zfWorker = null, zfReady = null, zfMic = null, zfFile = null;\n",
           """let zfWorker = null, zfReady = null, zfMic = null, zfFile = null;

/* Offline build: the model, onnxruntime-web and the worker are embedded in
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
  for (const n of ['onnx/config.json', 'onnx/tokens.txt', 'sherpa-onnx/encoder.int8.onnx',
                   'sherpa-onnx/decoder.int8.onnx', 'sherpa-onnx/joiner.int8.onnx'])
    files[n] = await offlineBytes(n);
  return { files, ort: await offlineBytes('ort'), wasm: await offlineBytes('wasm') };
}
""")
html = rep(html, "await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([code], { type:'application/javascript' })));",
           "await ctx.audioWorklet.addModule('data:text/javascript;base64,' + btoa(code));")

blobs = "".join(
    f'<script type="application/octet-stream" data-name="{name}">'
    f'{base64.b64encode(gzip.compress(fetch(name, url), 6)).decode()}</script>\n'
    for name, url in SOURCES.items())
blobs += (f'<script type="application/octet-stream" data-name="worker">'
          f'{base64.b64encode(worker.encode()).decode()}</script>\n')
html = rep(html, "</body>", blobs + "</body>")

OUT.parent.mkdir(parents=True, exist_ok=True)
OUT.write_text(html, encoding="utf8")
print(f"built {OUT} ({OUT.stat().st_size / 1e6:.1f} MB)")
