// rosin-say.js - pronunciation fixes for the voice (subs/chat keep the real text)
// load before rosin-web.js + rosin-remote.js
(() => {
  const KEY = "rosin.sayFixes";
  let list = [];
  try {
    list = JSON.parse(localStorage.getItem(KEY) || "[]");
    if (!Array.isArray(list)) list = [];
  } catch {
    list = [];
  }
  let rules = null;
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const key = (w) =>
    String(w || "")
      .normalize("NFC")
      .toLowerCase()
      .replace(/\s+/g, " ")
      .trim();
  function compile() {
    rules = list
      .filter((f) => f && f.word && f.say)
      .slice()
      .sort((a, b) => b.word.length - a.word.length) // "Pokemon Go" before "Pokemon"
      .map((f) => ({
        say: String(f.say),
        k: key(f.word),
        re: new RegExp(
          `(?<![\\p{L}\\p{N}])${esc(key(f.word)).replace(/ /g, "\\s+")}((?:'s|’s|s)?)(?![\\p{L}\\p{N}])`,
          "giu",
        ),
      }));
  }
  function pokemon(t) {
    return t.replace(/pok[eé]mon/gi, (m, at, all) => {
      const before = at > 0 && /[A-Za-z0-9]/.test(all[at - 1]) ? " " : "";
      const next = all[at + m.length] || "";
      const after = /[A-Za-z0-9]/.test(next) && next !== "s" ? " " : "";
      return before + (m[0] === "P" ? "Pokey mon" : "pokey mon") + after;
    });
  }
  // A capital in what Rosin wrote stays a capital in what it says
  const keepCase = (orig, say) =>
    /^\p{Lu}/u.test(orig) && /^\p{Ll}/u.test(say) ? say[0].toUpperCase() + say.slice(1) : say;
  function apply(t) {
    let s = String(t || "").normalize("NFC");
    if (!rules) compile();
    for (const r of rules)
      s = s.replace(r.re, (m, tail) => keepCase(m, r.say) + (tail ? (tail.length > 1 ? "'s" : "s") : ""));
    // the built-in Pokemon rule comes after my own
    if (!rules.some((r) => /^pok[e\u00e9]mon$/.test(r.k))) s = pokemon(s);
    return s;
  }
  function set(next) {
    list = (Array.isArray(next) ? next : [])
      .filter((f) => f && f.word && f.say)
      .map((f) => ({ word: String(f.word), say: String(f.say) }));
    rules = null;
    try {
      localStorage.setItem(KEY, JSON.stringify(list));
    } catch {}
  }
  // what a "sounds like" may hold: letters, spaces, hyphens and apostrophes, a few words
  function cleanSay(s) {
    const t = String(s || "")
      .normalize("NFC")
      .replace(/[“”"]/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (!t || t.length > 60 || t.split(" ").length > 8 || !/^[\p{L}][\p{L}\p{M}' ’-]*$/u.test(t)) return "";
    return t;
  }
  function cleanWord(s) {
    const t = String(s || "")
      .normalize("NFC")
      .replace(/[“”"]/g, "")
      .replace(/^the word\s+/i, "")
      .replace(/\s+/g, " ")
      .trim();
    if (!t || t.length > 40 || t.split(" ").length > 4 || !/^[\p{L}\p{N}][\p{L}\p{N}\p{M}' ’._-]*$/u.test(t)) return "";
    return t;
  }
  // Is this a usable pronunciation fix?
  function valid(word, say) {
    const w = cleanWord(word),
      s = cleanSay(say);
    if (!w || !s || key(w) === key(s)) return null;
    if (new RegExp(`(?<![\\p{L}\\p{N}])${esc(key(w))}(?![\\p{L}\\p{N}])`, "iu").test(key(s))) return null;
    return { word: w, say: s };
  }
  const Q = `["“'‘]?`,
    QE = `["”'’]?`;
  const SAID = /\s+is\s+(?:actually\s+|really\s+)?pronounced\s+(?:like\s+|as\s+)?/i;
  const OTHER = [
    new RegExp(
      `\\bpronounce\\s+${Q}([\\p{L}\\p{N}][\\p{L}\\p{N}' ’._-]{0,38}?)${QE}\\s+(?:as|like)\\s+${Q}([^"”,.!?;:]{1,60})`,
      "iu",
    ),
    new RegExp(`\\bsay\\s+["“‘']([^"”’']{1,40})["”’']\\s+(?:as|like)\\s+${Q}([^"”,.!?;:]{1,60})`, "iu"),
  ];
  const sayPart = (s) =>
    String(s)
      .replace(/^["“'‘]/, "")
      .split(/["”,.!?;:]/)[0]
      .replace(/\s+(?:not|instead|okay|ok|please)\b.*$/i, "");
  // "X is pronounced Y"
  function wordBefore(left) {
    left = left.replace(/\s+$/, "");
    const q = /["“‘']([^"”’']{1,40})["”’']$/.exec(left);
    if (q) return q[1];
    const toks = left.split(/[\s,;:!?(]+/).filter(Boolean);
    if (!toks.length) return "";
    const out = [toks.pop().replace(/[.]+$/, "")];
    while (
      toks.length &&
      out.length < 3 &&
      /^[\p{Lu}\p{N}]/u.test(toks[toks.length - 1]) &&
      !/^(?:I|No|So|And|But|Actually|Also|Okay|Ok|Rosin|Hey)$/.test(toks[toks.length - 1])
    )
      out.unshift(toks.pop());
    return out.join(" ");
  }
  function parse(text) {
    const t = String(text || "").replace(/^\s*(?:hey\s+)?rosin\b[,:!]?\s*/i, "");
    const m = SAID.exec(t);
    if (m) {
      const v = valid(wordBefore(t.slice(0, m.index)), sayPart(t.slice(m.index + m[0].length)));
      if (v) return v;
    }
    for (const re of OTHER) {
      const o = re.exec(t);
      if (!o) continue;
      const v = valid(o[1], sayPart(o[2]));
      if (v) return v;
    }
    return null;
  }
  window.RosinSay = {
    apply,
    set,
    parse,
    valid,
    list: () => list.slice(),
    BUILTIN: [{ word: "Pokemon", say: "pokey mon" }],
  };
})();
