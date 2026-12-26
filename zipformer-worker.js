/*
 * zipformer-worker.js — on-device Hebrew speech recognition (Web Worker).
 *
 * PURPOSE
 *   Lets the app transcribe Hebrew completely inside the browser, with no API
 *   key and no audio leaving the device, both live from the microphone and from
 *   uploaded files. Model: "zipformer2-66m-streaming-he" by Yakov Kolani
 *   (CC-BY-4.0), trained on ivrit.ai data, loaded from the
 *   ivrit-ai/zipformer2-66m-streaming-he mirror on Hugging Face. We use its
 *   int8 sherpa-onnx export (~72MB in total).
 *
 * HOW IT WORKS
 *   1. init: downloads the three ONNX files (encoder, decoder, joiner), the
 *      token list and the encoder-state description (config.json) from Hugging
 *      Face at a pinned revision, stores them in the browser's Cache Storage so
 *      later visits load offline, and opens them with onnxruntime-web (WASM).
 *   2. audio: incoming PCM is resampled to 16 kHz, turned into 80-bin log-mel
 *      features (Kaldi-style fbank, the features the model was trained on), and
 *      fed to the streaming encoder in chunks of 128 feature frames (1.28 s).
 *      The encoder carries its own cached state from chunk to chunk.
 *   3. Each encoder output frame goes through greedy transducer search: the
 *      joiner scores "decoder state + this frame"; the best token is kept
 *      unless it is blank, and a kept token updates the decoder state.
 *   4. A pause of ~1.2 s after some text (or 20 s of continuous speech) closes
 *      the current segment and sends it to the page as final text, with the
 *      times of its first and last token (seconds since the recording or file
 *      started; the page uses them for subtitles); the open segment is sent as
 *      partial text after every chunk.
 *   5. finish: adds 1.5 s of silence (the model writes a word slightly after
 *      hearing it, so without it the last word can be cut), fills the last
 *      chunk, sends the remaining text and resets for the next recording or file.
 *
 * MESSAGES
 *   in : {type:'init'} | {type:'audio', samples:Float32Array, rate:number}
 *        | {type:'finish'}
 *   out: {type:'progress', pct, download} | {type:'ready'}
 *        (download is true only when some file is not saved yet, so the
 *        page says "downloading" only the first time, else "preparing")
 *        | {type:'text', finals:Segment[], partial:string, seconds:number}
 *        | {type:'finished', finals:Segment[]} | {type:'error', message}
 *   Segment = {text:string, start:number, end:number}  (seconds)
 */

const ORT_URL = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.30.0/dist/ort.wasm.min.mjs';
const ORT_DIST = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.30.0/dist/';
const REPO = 'ivrit-ai/zipformer2-66m-streaming-he';
const REVISION = 'ee769a2a13b887f91572eec349458bfb0fe79e7a';
const BASE = `https://huggingface.co/${REPO}/resolve/${REVISION}/`;
const CACHE_NAME = `zipformer2-he-${REVISION}`;
const MODEL_FILES = {
  encoder: 'sherpa-onnx/encoder.int8.onnx',
  decoder: 'sherpa-onnx/decoder.int8.onnx',
  joiner: 'sherpa-onnx/joiner.int8.onnx',
};

const SAMPLE_RATE = 16000;
const FRAME_LEN = 400;     // 25 ms analysis window
const FRAME_SHIFT = 160;   // 10 ms hop
const FFT_SIZE = 512;
const NUM_MEL = 80;
const ENDPOINT_SILENCE_SEC = 1.2;
const MAX_SEGMENT_SEC = 20;
const TAIL_SILENCE_SEC = 1.5; // added after the audio, as in the model card's usage example

let ort = null;
let sessions = null;
let cfg = null;
let symbols = null;
let recognizer = null;
let queue = Promise.resolve();

const post = (msg) => self.postMessage(msg);

/* ------------------------------------------------------------------ */
/* Model download (with Cache Storage) and session creation            */
/* ------------------------------------------------------------------ */

// Fetch a model file as ArrayBuffer, from Cache Storage when available.
// onBytes(n) is called as bytes arrive so the page can show progress.
async function fetchCached(path, onBytes) {
  const url = BASE + path;
  const cache = self.caches ? await caches.open(CACHE_NAME).catch(() => null) : null;
  const hit = cache && await cache.match(url);
  if (hit) {
    const buf = await hit.arrayBuffer();
    onBytes(buf.byteLength);
    return buf;
  }
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Model download failed (${res.status}) for ${path}`);
  const reader = res.body.getReader();
  const parts = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    size += value.length;
    onBytes(value.length);
  }
  const buf = new Uint8Array(size);
  let off = 0;
  for (const p of parts) { buf.set(p, off); off += p.length; }
  if (cache) await cache.put(url, new Response(buf.slice())).catch(() => {});
  return buf.buffer;
}

// True when every given URL is already saved in Cache Storage (no download needed).
async function allCached(urls) {
  try {
    const cache = await caches.open(CACHE_NAME);
    for (const url of urls) if (!(await cache.match(url))) return false;
    return true;
  } catch { return false; }
}

async function init() {
  if (sessions) { post({ type: 'ready' }); return; }
  ort = await import(ORT_URL);
  ort.env.wasm.wasmPaths = ORT_DIST;
  ort.env.wasm.numThreads = 1; // GitHub Pages is not cross-origin isolated

  const TOTAL = 72.4e6; // approximate size of all files, for the progress bar
  const paths = ['onnx/config.json', 'onnx/tokens.txt', ...Object.values(MODEL_FILES)];
  const download = !(await allCached(paths.map((p) => BASE + p)));
  let loaded = 0;
  const onBytes = (n) => {
    loaded += n;
    const pct = Math.min(99, (loaded / TOTAL) * 100);
    post({ type: 'progress', pct, download });
  };

  const text = async (p) => new TextDecoder().decode(await fetchCached(p, onBytes));
  cfg = JSON.parse(await text('onnx/config.json'));
  symbols = [];
  for (const line of (await text('onnx/tokens.txt')).split('\n')) {
    const m = line.match(/^(.*) (\d+)$/);
    if (m) symbols[Number(m[2])] = m[1];
  }

  const opts = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' };
  const s = {};
  for (const [key, path] of Object.entries(MODEL_FILES)) {
    s[key] = await ort.InferenceSession.create(new Uint8Array(await fetchCached(path, onBytes)), opts);
  }
  sessions = s;
  recognizer = new Recognizer();
  post({ type: 'ready' });
}

/* ------------------------------------------------------------------ */
/* Resampling: any input rate -> 16 kHz (streaming)                    */
/* ------------------------------------------------------------------ */

// Each output sample is the average of the input samples around its position
// (a box low-pass filter), which avoids most aliasing when going from
// 44.1/48 kHz down to 16 kHz. Good enough for speech recognition.
class Resampler {
  constructor(inRate) {
    this.step = inRate / SAMPLE_RATE;
    this.buf = new Float32Array(0);
    this.pos = 0; // position of the next output sample inside buf
  }

  process(input) {
    if (this.step === 1) return input;
    const buf = new Float32Array(this.buf.length + input.length);
    buf.set(this.buf);
    buf.set(input, this.buf.length);
    const half = this.step / 2;
    const out = [];
    while (this.pos + half < buf.length) {
      const from = Math.max(0, Math.floor(this.pos - half));
      const to = Math.min(buf.length, Math.ceil(this.pos + half));
      let sum = 0;
      for (let i = from; i < to; i++) sum += buf[i];
      out.push(sum / (to - from));
      this.pos += this.step;
    }
    const keep = Math.max(0, Math.floor(this.pos - half) - 1);
    this.buf = buf.slice(keep);
    this.pos -= keep;
    return Float32Array.from(out);
  }
}

/* ------------------------------------------------------------------ */
/* Kaldi-compatible fbank features (streaming)                         */
/* ------------------------------------------------------------------ */
// Settings match sherpa-onnx's defaults: povey window, pre-emphasis 0.97,
// DC removal, no dither, snip_edges=false, mel range 20..7600 Hz, log power.

const melOf = (hz) => 1127 * Math.log(1 + hz / 700);

// Triangular mel filters over the FFT bins: for each filter, the first bin
// it covers and the weight of each covered bin.
function buildMelFilters() {
  const binHz = SAMPLE_RATE / FFT_SIZE;
  const lo = melOf(20), hi = melOf(SAMPLE_RATE / 2 - 400);
  const delta = (hi - lo) / (NUM_MEL + 1);
  const filters = [];
  for (let m = 0; m < NUM_MEL; m++) {
    const left = lo + m * delta, center = left + delta, right = center + delta;
    let start = -1;
    const weights = [];
    for (let k = 0; k < FFT_SIZE / 2; k++) {
      const mel = melOf(k * binHz);
      if (mel > left && mel < right) {
        if (start < 0) start = k;
        weights.push(mel <= center ? (mel - left) / (center - left) : (right - mel) / (right - center));
      }
    }
    filters.push({ start, weights });
  }
  return filters;
}

// Precomputed FFT twiddle factors: exp(-2*pi*i*k/FFT_SIZE).
const TWIDDLE_COS = new Float64Array(FFT_SIZE / 2);
const TWIDDLE_SIN = new Float64Array(FFT_SIZE / 2);
for (let k = 0; k < FFT_SIZE / 2; k++) {
  TWIDDLE_COS[k] = Math.cos(-2 * Math.PI * k / FFT_SIZE);
  TWIDDLE_SIN[k] = Math.sin(-2 * Math.PI * k / FFT_SIZE);
}

// Radix-2 FFT of real input; returns power spectrum bins 0..FFT_SIZE/2-1.
function powerSpectrum(frame, re, im) {
  const n = FFT_SIZE;
  re.fill(0); im.fill(0);
  re.set(frame);
  for (let i = 1, j = 0; i < n; i++) { // bit-reversal permutation
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { const t = re[i]; re[i] = re[j]; re[j] = t; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const step = n / len;
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < len / 2; k++) {
        const wr = TWIDDLE_COS[k * step], wi = TWIDDLE_SIN[k * step];
        const a = i + k, b = a + len / 2;
        const xr = re[b] * wr - im[b] * wi, xi = re[b] * wi + im[b] * wr;
        re[b] = re[a] - xr; im[b] = im[a] - xi;
        re[a] += xr; im[a] += xi;
      }
    }
  }
  const p = new Float64Array(n / 2);
  for (let k = 0; k < n / 2; k++) p[k] = re[k] * re[k] + im[k] * im[k];
  return p;
}

class Fbank {
  constructor() {
    this.filters = buildMelFilters();
    this.window = new Float64Array(FRAME_LEN);
    for (let i = 0; i < FRAME_LEN; i++) {
      this.window[i] = Math.pow(0.5 - 0.5 * Math.cos(2 * Math.PI * i / (FRAME_LEN - 1)), 0.85);
    }
    this.re = new Float64Array(FFT_SIZE);
    this.im = new Float64Array(FFT_SIZE);
    this.wave = new Float32Array(0); // samples kept for frames not yet computed
    this.waveStart = 0;              // absolute index of wave[0]
    this.total = 0;                  // samples received so far
    this.frames = [];                // computed frames not yet consumed
    this.framesStart = 0;            // absolute index of frames[0]
  }

  get framesReady() { return this.framesStart + this.frames.length; }

  // With snip_edges=false, frame f is centered on sample f*160+80.
  static frameStart(f) { return f * FRAME_SHIFT + FRAME_SHIFT / 2 - FRAME_LEN / 2; }

  accept(samples) {
    const w = new Float32Array(this.wave.length + samples.length);
    w.set(this.wave);
    w.set(samples, this.wave.length);
    this.wave = w;
    this.total += samples.length;
    let f = this.framesReady;
    while (Fbank.frameStart(f) + FRAME_LEN <= this.total) {
      this.frames.push(this.computeFrame(Fbank.frameStart(f)));
      f++;
    }
    const drop = Math.max(0, Fbank.frameStart(f)) - this.waveStart;
    if (drop > 0) { this.wave = this.wave.slice(drop); this.waveStart += drop; }
  }

  computeFrame(start) {
    const x = new Float64Array(FRAME_LEN);
    let mean = 0;
    for (let i = 0; i < FRAME_LEN; i++) {
      let s = start + i;
      if (s < 0) s = -s - 1; // mirror before the first sample (frame 0 only)
      x[i] = this.wave[s - this.waveStart];
      mean += x[i];
    }
    mean /= FRAME_LEN;
    for (let i = 0; i < FRAME_LEN; i++) x[i] -= mean;
    for (let i = FRAME_LEN - 1; i > 0; i--) x[i] -= 0.97 * x[i - 1];
    x[0] -= 0.97 * x[0];
    for (let i = 0; i < FRAME_LEN; i++) x[i] *= this.window[i];
    const power = powerSpectrum(x, this.re, this.im);
    const out = new Float32Array(NUM_MEL);
    for (let m = 0; m < NUM_MEL; m++) {
      const { start: s0, weights } = this.filters[m];
      let e = 0;
      for (let k = 0; k < weights.length; k++) e += weights[k] * power[s0 + k];
      out[m] = Math.log(Math.max(e, 1.1920929e-7));
    }
    return out;
  }

  // Copy n frames starting at absolute frame index `from` into one flat array.
  take(from, n) {
    const out = new Float32Array(n * NUM_MEL);
    for (let i = 0; i < n; i++) out.set(this.frames[from + i - this.framesStart], i * NUM_MEL);
    return out;
  }

  dropBefore(frame) {
    const n = frame - this.framesStart;
    if (n > 0) { this.frames.splice(0, n); this.framesStart = frame; }
  }
}

/* ------------------------------------------------------------------ */
/* Streaming transducer recognizer                                     */
/* ------------------------------------------------------------------ */

class Recognizer {
  constructor() { this.reset(); }

  reset() {
    this.resampler = null;
    this.fbank = new Fbank();
    this.processed = 0; // feature frames already consumed by the encoder
    this.states = cfg.states.map((s) => {
      const size = s.shape.reduce((a, b) => a * b, 1);
      const data = s.type === 'int64' ? new BigInt64Array(size) : new Float32Array(size);
      return new ort.Tensor(s.type, data, s.shape);
    });
    this.context = [-1, cfg.blank_id]; // last tokens fed to the decoder
    this.decoderOut = null;
    this.tokens = [];       // tokens of the open segment
    this.segFrames = 0;     // encoder frames in the open segment
    this.silentFrames = 0;  // blank frames since the last token
    this.frame = 0;         // encoder frames decoded since reset (the clock for timestamps)
    this.firstFrame = 0;    // frame of the open segment's first token
    this.lastFrame = 0;     // frame of the open segment's last token
    this.frameSec = (cfg.decode_chunk_len * 0.01) / cfg.encoder_frames_per_chunk;
  }

  textOf(ids) { return ids.map((i) => symbols[i]).join('').replace(/▁/g, ' ').trim(); }

  // A finished segment: its text plus start/end seconds (from its first and last
  // token), used by the page to build timed subtitles.
  segment() {
    return { text:this.textOf(this.tokens), start:this.firstFrame * this.frameSec,
             end:(this.lastFrame + 1) * this.frameSec };
  }

  async runDecoder() {
    const y = new ort.Tensor('int64', BigInt64Array.from(this.context.map(BigInt)), [1, cfg.context_size]);
    this.decoderOut = (await sessions.decoder.run({ y })).decoder_out;
  }

  async accept(samples, rate) {
    if (!this.resampler) this.resampler = new Resampler(rate);
    this.fbank.accept(this.resampler.process(samples));
    const finals = [];
    while (this.processed + cfg.T <= this.fbank.framesReady) await this.runChunk(finals);
    return finals;
  }

  async runChunk(finals) {
    if (!this.decoderOut) await this.runDecoder();
    const feeds = { x: new ort.Tensor('float32', this.fbank.take(this.processed, cfg.T), [1, cfg.T, NUM_MEL]) };
    cfg.states.forEach((s, i) => { feeds[s.name] = this.states[i]; });
    const out = await sessions.encoder.run(feeds);
    this.states = cfg.states.map((s) => out['new_' + s.name]);
    this.processed += cfg.decode_chunk_len;
    this.fbank.dropBefore(this.processed);

    const enc = out.encoder_out;
    const [, frames, dim] = enc.dims;
    const decDim = this.decoderOut.dims[1];
    for (let t = 0; t < frames; t++) {
      const { logit } = await sessions.joiner.run({
        encoder_out: new ort.Tensor('float32', enc.data.slice(t * dim, (t + 1) * dim), [1, dim]),
        decoder_out: new ort.Tensor('float32', this.decoderOut.data, [1, decDim]),
      });
      const l = logit.data;
      let best = 0;
      for (let k = 1; k < l.length; k++) if (l[k] > l[best]) best = k;
      this.segFrames++;
      this.frame++;
      if (best !== cfg.blank_id && best !== cfg.unk_id) {
        if (!this.tokens.length) this.firstFrame = this.frame - 1;
        this.lastFrame = this.frame - 1;
        this.tokens.push(best);
        this.context = [...this.context.slice(1), best];
        this.silentFrames = 0;
        await this.runDecoder();
      } else {
        this.silentFrames++;
      }
      this.checkEndpoint(finals);
    }
  }

  // Close the open segment after a pause, or when it gets too long.
  checkEndpoint(finals) {
    const pause = this.silentFrames * this.frameSec >= ENDPOINT_SILENCE_SEC;
    const tooLong = this.segFrames * this.frameSec >= MAX_SEGMENT_SEC;
    if ((pause && this.tokens.length) || tooLong) {
      if (this.tokens.length) finals.push(this.segment());
      this.tokens = [];
      this.segFrames = 0;
      this.silentFrames = 0;
    }
  }

  // Add the tail silence, fill up the last partial chunk so it is decoded too,
  // and return the rest of the text.
  async finish() {
    this.fbank.accept(new Float32Array(TAIL_SILENCE_SEC * SAMPLE_RATE));
    const missing = this.processed + cfg.T - this.fbank.framesReady;
    if (missing > 0) this.fbank.accept(new Float32Array((missing + 2) * FRAME_SHIFT));
    const finals = [];
    while (this.processed + cfg.T <= this.fbank.framesReady) await this.runChunk(finals);
    if (this.tokens.length) finals.push(this.segment());
    this.reset();
    return finals;
  }
}

/* ------------------------------------------------------------------ */
/* Message handling (serialized so chunks are decoded in order)        */
/* ------------------------------------------------------------------ */

self.onmessage = (e) => {
  const msg = e.data;
  queue = queue.then(async () => {
    if (msg.type === 'init') return init();
    if (!recognizer) return;
    if (msg.type === 'audio') {
      const finals = await recognizer.accept(msg.samples, msg.rate);
      post({
        type: 'text', finals,
        partial: recognizer.textOf(recognizer.tokens),
        seconds: recognizer.processed / 100,
      });
    } else if (msg.type === 'finish') {
      post({ type: 'finished', finals: await recognizer.finish() });
    }
  }).catch((err) => {
    console.error('[zipformer-worker]', err);
    post({ type: 'error', message: err && err.message ? err.message : String(err) });
  });
};
