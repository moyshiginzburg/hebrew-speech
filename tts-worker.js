/*
 * tts-worker.js — on-device Hebrew text to speech (Web Worker).
 *
 * PURPOSE
 *   Lets the app read Hebrew text aloud completely inside the browser, with no
 *   API key and no text leaving the device ("המכשיר שלי (חינם)"). Two voices:
 *     - "noa" (female, the default): Piper VITS voice by thewh1teagle
 *       (thewh1teagle/piper-he-noa, CC-BY-4.0), ~77MB, 22.05 kHz.
 *     - "tiny" (male): tiny-voca-he he-v3 by Idan Buzaglo, trained on ivrit.ai
 *       crowd-recital speech (CC-BY-4.0 weights, Apache-2.0 code), ~21MB, 24 kHz.
 *   Both read stressed IPA made by renikud (renikud/renikud, CC-BY-4.0, ~21MB),
 *   a character-level Hebrew G2P model that guesses how unpointed Hebrew is read.
 *
 * HOW IT WORKS
 *   1. A 'speak' message loads (once) the G2P model and the chosen voice: each
 *      file is downloaded from a pinned revision, stored in Cache Storage so
 *      later visits work offline, and opened with onnxruntime-web (WASM, one
 *      thread). Only the voice that is used is downloaded.
 *   2. The text is cleaned and numbers, times, percents and a few acronyms are
 *      turned into Hebrew words (feminine counting form).
 *   3. It is split into sentences, and long sentences into shorter pieces
 *      (after commas, else between words), so each model call stays within
 *      what the models were trained on.
 *   4. Each piece: renikud -> IPA -> voice model -> audio samples. Pieces are
 *      joined with a short pause, the whole clip is scaled down if it peaks
 *      above 0.95, and it is returned to the page as a 16-bit WAV file.
 *
 * MESSAGES
 *   in : {type:'speak', id, text, voice:'noa'|'tiny', speed:number}
 *   out: {type:'progress', id, stage:'download'|'load'|'speak', pct}
 *        ('download' only when a needed file is not saved yet; 'load' when
 *        the files are saved and only opened into memory)
 *        | {type:'done', id, wav:ArrayBuffer} | {type:'error', id, message, code}
 *   Every answer carries the id of its request, so the page can drop the
 *   answers of a reading the user already stopped.
 */

const ORT_URL = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.30.0/dist/ort.wasm.min.mjs';
const ORT_DIST = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.30.0/dist/';

// Model files, pinned to exact revisions so a change upstream cannot break the site.
const FILES = {
  g2p: { url: 'https://huggingface.co/renikud/renikud/resolve/a59c632c8cbac0f8c63f298cad77ef3a3a2547c9/model.onnx', size: 20620594 },
  noa: { url: 'https://huggingface.co/thewh1teagle/piper-he-noa/resolve/23f8e06909e9a1e562a50f99df63e3785451379a/he_IL-noa-medium.onnx', size: 77056101 },
  noaConfig: { url: 'https://huggingface.co/thewh1teagle/piper-he-noa/resolve/23f8e06909e9a1e562a50f99df63e3785451379a/he_IL-noa-medium.onnx.json', size: 5048 },
  tiny: { url: 'https://raw.githubusercontent.com/buzagloidan/tiny-voca-he/fdc9b3080984c94768239989391fbaddcf9b5519/models/he-v3/tiny-voca-he.onnx', size: 21361734 },
};
const CACHE_NAME = 'he-tts-v1';
const PAUSE_SEC = 0.15;      // silence between sentences / pieces
const MAX_PIECE_CHARS = 160; // longer sentences are cut (tiny-voca was trained on <= 217 tokens)

let ort = null;
let g2p = null;
const voices = {};           // voice id -> { rate, synth(ipa, speed) }
let queue = Promise.resolve();
let currentId = null;        // id of the request being worked on

const post = (msg, transfer) => self.postMessage({ ...msg, id: currentId }, transfer || []);

/* ------------------------------------------------------------------ */
/* Download (with Cache Storage) and session creation                  */
/* ------------------------------------------------------------------ */

// Fetch a file as ArrayBuffer, from Cache Storage when available.
// onBytes(n) is called as bytes arrive so the page can show progress.
async function fetchCached(key, onBytes) {
  const { url } = FILES[key];
  const cache = self.caches ? await caches.open(CACHE_NAME).catch(() => null) : null;
  const hit = cache && await cache.match(url);
  if (hit) {
    const buf = await hit.arrayBuffer();
    onBytes(buf.byteLength);
    return buf;
  }
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Model download failed (${res.status}) for ${key}`);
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

// True when every given file is already saved in Cache Storage (no download needed).
async function allCached(keys) {
  try {
    const cache = await caches.open(CACHE_NAME);
    for (const key of keys) if (!(await cache.match(FILES[key].url))) return false;
    return true;
  } catch { return false; }
}

// Load the runtime, the G2P and one voice (whatever is still missing).
async function ensureLoaded(voice) {
  const needed = [];
  if (!g2p) needed.push('g2p');
  if (!voices[voice]) needed.push(...(voice === 'tiny' ? ['tiny'] : ['noaConfig', 'noa']));
  if (!needed.length) return;

  if (!ort) {
    ort = await import(ORT_URL);
    ort.env.wasm.wasmPaths = ORT_DIST;
    ort.env.wasm.numThreads = 1; // GitHub Pages is not cross-origin isolated
  }
  const total = needed.reduce((s, k) => s + FILES[k].size, 0);
  const stage = (await allCached(needed)) ? 'load' : 'download';
  let loaded = 0;
  const onBytes = (n) => {
    loaded += n;
    post({ type: 'progress', stage, pct: Math.min(99, (loaded / total) * 100) });
  };
  const opts = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' };
  const open = async (key) => ort.InferenceSession.create(new Uint8Array(await fetchCached(key, onBytes)), opts);

  if (!g2p) g2p = new Renikud(await open('g2p'));
  if (!voices[voice]) {
    if (voice === 'tiny') voices.tiny = tinyVocaVoice(await open('tiny'));
    else {
      const cfg = JSON.parse(new TextDecoder().decode(await fetchCached('noaConfig', onBytes)));
      voices.noa = piperVoice(await open('noa'), cfg);
    }
  }
}

/* ------------------------------------------------------------------ */
/* Text normalization: digits and symbols -> Hebrew words               */
/* ------------------------------------------------------------------ */

const ONES = ['אפס', 'אחת', 'שתיים', 'שלוש', 'ארבע', 'חמש', 'שש', 'שבע', 'שמונה', 'תשע'];
const TEENS = ['עשר', 'אחת עשרה', 'שתים עשרה', 'שלוש עשרה', 'ארבע עשרה', 'חמש עשרה', 'שש עשרה', 'שבע עשרה', 'שמונה עשרה', 'תשע עשרה'];
const TENS = ['', '', 'עשרים', 'שלושים', 'ארבעים', 'חמישים', 'שישים', 'שבעים', 'שמונים', 'תשעים'];
const HUNDREDS = ['', 'מאה', 'מאתיים', 'שלוש מאות', 'ארבע מאות', 'חמש מאות', 'שש מאות', 'שבע מאות', 'שמונה מאות', 'תשע מאות'];
const THOUSANDS = ['', 'אלף', 'אלפיים', 'שלושת אלפים', 'ארבעת אלפים', 'חמשת אלפים', 'ששת אלפים', 'שבעת אלפים', 'שמונת אלפים', 'תשעת אלפים', 'עשרת אלפים'];
const ACRONYMS = { 'ש"ח': 'שקלים', 'ש״ח': 'שקלים', 'ת"א': 'תל אביב', 'ת״א': 'תל אביב', "וכו'": 'וכולי', 'וכו׳': 'וכולי', 'ד"ר': 'דוקטור', 'ד״ר': 'דוקטור' };

// Words for 0..999 as a list, so "ו" can be put on the last one.
function below1000(n) {
  const out = [];
  const h = Math.floor(n / 100), r = n % 100;
  if (h) out.push(HUNDREDS[h]);
  if (r >= 20) { out.push(TENS[Math.floor(r / 10)]); if (r % 10) out.push(ONES[r % 10]); }
  else if (r >= 10) out.push(TEENS[r - 10]);
  else if (r) out.push(ONES[r]);
  return out;
}
function numberWords(n) {
  if (n === 0) return 'אפס';
  if (n >= 1e9) return [...String(n)].map((c) => ONES[+c]).join(' '); // read very long numbers digit by digit
  const parts = [];
  const millions = Math.floor(n / 1e6), thousands = Math.floor((n % 1e6) / 1000), rest = n % 1000;
  if (millions) parts.push(millions === 1 ? 'מיליון' : `${numberWords(millions)} מיליון`);
  if (thousands) parts.push(thousands <= 10 ? THOUSANDS[thousands] : `${below1000(thousands).join(' ')} אלף`);
  parts.push(...below1000(rest));
  if (parts.length > 1) parts[parts.length - 1] = 'ו' + parts[parts.length - 1];
  return parts.join(' ');
}
function readNumber(x) {
  const [i, d] = x.split('.');
  let s = numberWords(parseInt(i, 10));
  if (d) s += ' נקודה ' + (d.length <= 2 ? numberWords(parseInt(d, 10)) : [...d].map((c) => ONES[+c]).join(' '));
  return s;
}
function normalizeHebrew(text) {
  for (const [k, v] of Object.entries(ACRONYMS)) text = text.split(k).join(v);
  text = text.replace(/₪/g, ' שקלים ').replace(/[֑-ׇ]/g, ''); // pointed input: the G2P reads plain letters
  const P = '(?:([בהוכלמש])-?)?'; // a one-letter prefix glued to a number (ב-1948) stays on its first word
  text = text.replace(new RegExp(P + '(\\d{1,2}):(\\d{2})', 'g'), (_, p, h, m) =>
    (p || '') + numberWords(+h) + (+m ? ' ו' + numberWords(+m) : ''));
  text = text.replace(new RegExp(P + '(\\d+(?:\\.\\d+)?)\\s?%', 'g'), (_, p, x) => (p || '') + readNumber(x) + ' אחוז');
  text = text.replace(new RegExp(P + '(\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.(\\d+))?', 'g'), (_, p, i, d) =>
    (p || '') + readNumber(i.replace(/,/g, '') + (d ? '.' + d : '')));
  return text.replace(/\s+/g, ' ').trim();
}

/* ------------------------------------------------------------------ */
/* Splitting into pieces the models can read                           */
/* ------------------------------------------------------------------ */

// Sentences, each ending with a mark (a voice lets the sound fall before a
// mark; without one the audio breaks off). Long ones are cut after commas,
// else in two between words, until every piece is short enough.
function pieces(text) {
  const out = [];
  const cut = (s) => {
    if (s.length <= MAX_PIECE_CHARS) { out.push(s); return; }
    const byComma = s.split(/(?<=[,;:])\s+/);
    if (byComma.length > 1) { byComma.forEach(cut); return; }
    const words = s.split(' ');
    if (words.length < 2) { out.push(s); return; }
    const half = Math.ceil(words.length / 2);
    cut(words.slice(0, half).join(' '));
    cut(words.slice(half).join(' '));
  };
  for (let s of text.split(/(?<=[.!?…])\s+|\n+/)) {
    s = s.trim();
    if (!/[א-ת]/.test(s)) continue; // nothing Hebrew to read
    if (!/[.!?…,;:]$/.test(s)) s += '.';
    cut(s);
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* G2P: renikud (port of renikud_onnx/__init__.py)                     */
/* ------------------------------------------------------------------ */

// The model's vocabularies and rules (its ONNX metadata, which
// onnxruntime-web does not expose, copied here).
const RENIKUD_META = {"vocab": {"b": 6, "[SEP]": 2, "*": 50, "-": 53, "ם": 87, ";": 57, "|": 70, "d": 8, "ף": 93, ",": 52, "`": 68, "&": 46, "\\": 64, "{": 69, "x": 28, "'": 47, "ח": 81, "[PAD]": 0, ".": 54, "f": 10, "=": 59, "ס": 91, "ק": 97, "m": 17, "׳": 102, "1": 32, "q": 21, "מ": 88, "a": 5, "ע": 92, "״": 103, "u": 25, "[": 63, "[CLS]": 1, "}": 71, "ג": 76, "ד": 77, "7": 38, "ט": 82, "i": 13, "נ": 90, "8": 39, "n": 18, "%": 45, "ה": 78, "/": 55, "6": 37, "2": 33, "ז": 80, "l": 16, " ": 73, "ך": 84, "4": 35, "_": 67, "]": 65, "<": 58, "t": 24, "צ": 96, "ש": 99, "z": 30, "5": 36, "o": 19, "~": 72, "־": 101, "(": 48, ")": 49, "א": 74, "[MASK]": 4, "g": 11, "ל": 86, "v": 26, "0": 31, "s": 23, "ץ": 95, "#": 43, "\"": 42, "ב": 75, "h": 12, "!": 41, "r": 22, "^": 66, "כ": 85, "@": 62, "ן": 89, "y": 29, "ת": 100, "e": 9, "י": 83, "ו": 79, ":": 56, "w": 27, "פ": 94, "j": 14, "c": 7, "k": 15, "?": 61, "[UNK]": 3, "+": 51, "ר": 98, ">": 60, "9": 40, "3": 34, "p": 20, "$": 44}, "consonant_vocab": {"0": "∅", "1": "b", "2": "v", "3": "d", "4": "h", "5": "z", "6": "χ", "7": "t", "8": "j", "9": "k", "10": "l", "11": "m", "12": "n", "13": "s", "14": "f", "15": "p", "16": "ts", "17": "tʃ", "18": "w", "19": "ʔ", "20": "ɡ", "21": "ʁ", "22": "ʃ", "23": "ʒ", "24": "dʒ"}, "vowel_vocab": {"0": "∅", "1": "a", "2": "e", "3": "i", "4": "o", "5": "u"}, "letter_consonant_constraints": {"א": [19, 0], "ב": [1, 2], "ג": [20, 24], "ד": [3], "ה": [4, 0], "ו": [2, 18, 0], "ז": [5, 23], "ח": [6], "ט": [7], "י": [8, 0], "כ": [9, 6], "ך": [9, 6], "ל": [10], "מ": [11], "ם": [11], "נ": [12], "ן": [12], "ס": [13], "ע": [19, 0], "פ": [15, 14], "ף": [15, 14], "צ": [16, 17], "ץ": [16, 17], "ק": [9], "ר": [21], "ש": [22, 13], "ת": [7]}, "geresh_map": {"ץ": "tʃ", "צ": "tʃ", "ז": "ʒ", "ג": "dʒ"}, "cls_token_id": 1, "sep_token_id": 2};

class Renikud {
  constructor(session) { this.session = session; }

  // Hebrew text -> stressed IPA. Per letter: the best consonant allowed for
  // that letter, the best vowel, and per word the letter with the highest
  // stress score. Characters that are not Hebrew letters pass through.
  async phonemize(text) {
    const M = RENIKUD_META;
    text = text.replace(/[׳'`´]/g, "'").replace(/[״"“”]/g, '"');
    const chars = [...text.normalize('NFD')];
    const unk = M.vocab['[UNK]'] ?? 0;
    const ids = [M.cls_token_id, ...chars.map((c) => M.vocab[c] ?? unk), M.sep_token_id];
    const T = ids.length;
    const out = await this.session.run({
      input_ids: new ort.Tensor('int64', BigInt64Array.from(ids.map(BigInt)), [1, T]),
      attention_mask: new ort.Tensor('int64', new BigInt64Array(T).fill(1n), [1, T]),
    });
    const C = out.consonant_logits, V = out.vowel_logits, S = out.stress_logits;
    const nc = C.dims[2], nv = V.dims[2], ns = S.dims[2];
    const row = (t, data, n) => data.subarray(t * n, (t + 1) * n);
    const argmax = (a) => a.reduce((b, x, i) => (x > a[b] ? i : b), 0);

    const stressed = new Set();
    let best = -1, bestScore = -Infinity;
    for (let i = 0; i <= chars.length; i++) {
      if (i === chars.length || /\s/.test(chars[i])) {
        if (best >= 0) stressed.add(best);
        best = -1; bestScore = -Infinity;
        continue;
      }
      const sc = row(i + 1, S.data, ns)[1];
      if (sc > bestScore) { bestScore = sc; best = i + 1; }
    }

    let res = '';
    for (let i = 0; i < chars.length; i++) {
      const ch = chars[i], t = i + 1;
      if (!(ch >= 'א' && ch <= 'ת')) { if (ch !== "'" && ch !== '"') res += ch; continue; }
      const cl = row(t, C.data, nc);
      let cid = argmax(cl);
      const allow = M.letter_consonant_constraints[ch];
      if (allow && !allow.includes(cid)) cid = allow.reduce((b, x) => (cl[x] > cl[b] ? x : b), allow[0]);
      let cons = M.consonant_vocab[cid] ?? '∅';
      if (M.geresh_map[ch] && chars[i + 1] === "'") cons = M.geresh_map[ch];
      const vowel = M.vowel_vocab[argmax(row(t, V.data, nv))] ?? '∅';
      const st = stressed.has(t) ? 'ˈ' : '';
      const wordFinal = i + 1 >= chars.length || !/\p{L}/u.test(chars[i + 1]);
      if (ch === 'ח' && wordFinal && vowel === 'a') res += st + 'aχ'; // furtive patah
      else res += (cons !== '∅' ? cons : '') + st + (vowel !== '∅' ? vowel : '');
    }
    return res;
  }
}

/* ------------------------------------------------------------------ */
/* Voices                                                               */
/* ------------------------------------------------------------------ */

const i64 = (a) => new ort.Tensor('int64', BigInt64Array.from(a.map(BigInt)), [1, a.length]);
const f32 = (x) => new ort.Tensor('float32', Float32Array.from([x]), [1]);

// Piper VITS: ids = BOS PAD, then each IPA symbol followed by PAD, then EOS.
function piperVoice(session, cfg) {
  const map = cfg.phoneme_id_map, inf = cfg.inference;
  return {
    rate: cfg.audio.sample_rate,
    async synth(ipa, speed) {
      const ids = [...map['^'], ...map['_']];
      for (const ph of ipa.normalize('NFC')) if (map[ph]) ids.push(...map[ph], ...map['_']);
      ids.push(...map['$']);
      const out = await session.run({
        input: i64(ids),
        input_lengths: new ort.Tensor('int64', BigInt64Array.from([BigInt(ids.length)]), [1]),
        scales: new ort.Tensor('float32', Float32Array.from([inf.noise_scale, inf.length_scale / speed, inf.noise_w]), [3]),
        sid: new ort.Tensor('int64', BigInt64Array.from([0n]), [1]), // speaker 0 = noa (Hebrew)
      });
      return out[session.outputNames[0]].data;
    },
  };
}

// tiny-voca-he: IPA -> token ids + stress levels (port of the project's
// web/tokenize.js, Apache-2.0, Idan Buzaglo), then one model call.
function tinyVocaVoice(session) {
  return {
    rate: 24000,
    async synth(ipa, speed) {
      const tk = tinyTokenize(ipa);
      const out = await session.run({
        tokens: i64(tk.ids), stress: i64(tk.stress),
        voice: new ort.Tensor('int64', BigInt64Array.from([0n]), [1]),
        speed: f32(speed), pitch_shift: f32(0), pitch_range: f32(1),
      });
      return out.audio.data;
    },
  };
}

const TV_SPECIALS = ['<pad>', '<bos>', '<eos>', '<sp>', '<unk>'];
const TV_PUNCT = [',', '.', '?', '!', ';', ':', '"', "'", '(', ')', '—', '…'];
const TV_PHONES = ['p', 'b', 't', 'd', 'k', 'ɡ', 'f', 'v', 's', 'z', 'ʃ', 'ʒ', 'χ', 'h', 'ʁ', 'm', 'n', 'l', 'j', 'w', 'ʔ', 'ts', 'tʃ', 'dʒ', 'a', 'e', 'i', 'o', 'u'];
const TV_ID = Object.fromEntries([...TV_SPECIALS, ...TV_PUNCT, ...TV_PHONES].map((s, i) => [s, i]));
const TV_PHONE_SET = new Set(TV_PHONES), TV_VOWELS = new Set(['a', 'e', 'i', 'o', 'u']), TV_PUNCT_SET = new Set(TV_PUNCT);
const TV_STRESS = { 'ˈ': 1, 'ˌ': 2 }, TV_AFFRICATES = ['ts', 'tʃ', 'dʒ'];
const TV_FALLBACK = { x: ['χ'], r: ['ʁ'], g: ['ɡ'], 'ʤ': ['dʒ'], 'ʧ': ['tʃ'], 'ʦ': ['ts'], c: ['ts'] };
const TV_QUOTES = { '‘': "'", '’': "'", '‚': "'", '‛': "'", '`': "'", '´': "'", '׳': "'", '“': '"', '”': '"', '„': '"', '‟': '"', '«': '"', '»': '"', '״': '"', '–': '—', '―': '—', '[': '(', '{': '(', ']': ')', '}': ')' };

function tvSplitWord(word) {
  const units = []; let pending = 0, i = 0;
  const chars = [...word];
  while (i < chars.length) {
    const c = chars[i];
    if (c in TV_STRESS) { pending = TV_STRESS[c]; i++; continue; }
    if (/[\p{Mn}\p{Cf}]/u.test(c) || 'ː-‐־'.includes(c)) { i++; continue; }
    const rest = chars.slice(i).join('');
    const phone = TV_AFFRICATES.find((a) => rest.startsWith(a)) ?? c;
    i += [...phone].length;
    const mapped = TV_PHONE_SET.has(phone) ? [phone] : TV_FALLBACK[phone];
    if (!mapped) { units.push([phone, 0]); continue; }
    for (const item of mapped) {
      let level = 0;
      if (TV_VOWELS.has(item) && pending) { level = pending; pending = 0; }
      units.push([item, level]);
    }
  }
  return units;
}
function tinyTokenize(ipa) {
  ipa = [...ipa.normalize('NFC')].map((c) => TV_QUOTES[c] ?? c).join('')
    .replace(/\.{3,}/g, '…').replace(/-{2,}|\s-\s/g, '—').replace(/\s+/g, ' ').trim();
  const pieces = []; let words = [];
  for (const raw of ipa.split(' ')) {
    const chars = [...raw]; let start = 0;
    chars.forEach((c, i) => {
      if (!TV_PUNCT_SET.has(c)) return;
      const before = chars.slice(start, i).join('');
      if (before) words.push(tvSplitWord(before));
      if (words.length) { pieces.push([false, words]); words = []; }
      pieces.push([true, c]);
      start = i + 1;
    });
    const tail = chars.slice(start).join('');
    if (tail) words.push(tvSplitWord(tail));
  }
  if (words.length) pieces.push([false, words]);
  const symbols = ['<bos>'], stress = [0];
  for (const [isPunct, value] of pieces) {
    if (isPunct) { if (symbols.at(-1) !== value) { symbols.push(value); stress.push(0); } continue; }
    for (const word of value) {
      if (!word.length) continue;
      const last = symbols.at(-1);
      if (TV_PHONE_SET.has(last) || last === '<unk>') { symbols.push('<sp>'); stress.push(0); }
      for (let [phone, level] of word) {
        if (!TV_PHONE_SET.has(phone)) phone = '<unk>';
        symbols.push(phone); stress.push(level);
      }
    }
  }
  symbols.push('<eos>'); stress.push(0);
  return { ids: symbols.map((s) => TV_ID[s]), stress };
}

/* ------------------------------------------------------------------ */
/* Speak: text -> WAV                                                   */
/* ------------------------------------------------------------------ */

function toWav(chunks, rate) {
  const gap = Math.round(PAUSE_SEC * rate);
  const n = chunks.reduce((s, c) => s + c.length, 0) + gap * Math.max(0, chunks.length - 1);
  let peak = 0;
  for (const c of chunks) for (let i = 0; i < c.length; i++) peak = Math.max(peak, Math.abs(c[i]));
  const gain = peak > 0.95 ? 0.95 / peak : 1;
  const buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); str(8, 'WAVEfmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, n * 2, true);
  let o = 44;
  chunks.forEach((c, k) => {
    if (k) o += gap * 2; // silence (the buffer starts zeroed)
    for (let i = 0; i < c.length; i++, o += 2) v.setInt16(o, Math.max(-1, Math.min(1, c[i] * gain)) * 32767, true);
  });
  return buf;
}

async function speak({ text, voice, speed }) {
  voice = voice === 'tiny' ? 'tiny' : 'noa';
  await ensureLoaded(voice);
  const list = pieces(normalizeHebrew(text));
  if (!list.length) throw Object.assign(new Error('no Hebrew text to read'), { code: 'empty' });
  const v = voices[voice], chunks = [];
  for (let k = 0; k < list.length; k++) {
    post({ type: 'progress', stage: 'speak', pct: (k / list.length) * 100 });
    chunks.push(await v.synth(await g2p.phonemize(list[k]), speed || 1));
  }
  const wav = toWav(chunks, v.rate);
  post({ type: 'done', wav }, [wav]);
}

self.onmessage = (e) => {
  const msg = e.data;
  if (msg.type !== 'speak') return;
  queue = queue.then(() => { currentId = msg.id; return speak(msg); }).catch((err) => {
    console.error('[tts-worker]', err);
    post({ type: 'error', message: String(err && err.message || err), code: err && err.code });
  });
};
