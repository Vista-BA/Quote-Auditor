// Trade check (pilot): the Plumbing "Check 2" rules, scope gaps and padded or duplicate lines, worked
// out in code from the quote text. No model call. Shown in the tool only and never written to
// ClickUp: the owner's rule allows one field, OSHA Check, and this adds none.
//
// Ported from the Trade Specialist study's Python rules (c2_plumbing.py, the 12 kept rules
// C2-PLB-01..15, with the parsers they use) and kept identical to them: on the study's 6,763
// Plumbing quotes the port gives the same findings, line for line (CLAUDE.md has the run). Ids,
// severities, messages and the "Proposed rule" statements are the study's own. The rules are
// proposals for a person to approve, so the queue labels them as a pilot.
//
// The rules need the quote as ClickUp has it: a line only counts as priced when it carries an
// amount, and the duplicate rules compare amounts. The stored quote has its amounts removed, so
// the check runs when the quote is read from ClickUp (lib/track.js) and only the findings are
// kept: rule, severity, message and the quote line with its amounts removed (cleanLine).
//
// Runs only when TRADE_CHECK=on and the work order's "Trade" field in ClickUp says Plumbing. A
// work order with no Trade is not checked: the study guessed a trade from the fault words, the
// tool does not.
import { stripMoney } from "./money.js";

// ---------------------------------------------------------------- Python's regex, in JS
// The patterns below are the Python ones, copied as written. Python reads \w, \b, \s and \d with
// Unicode (a one-half sign is a word character, a no-break space is a space); JS does not, so
// py() swaps them for the Unicode classes Python uses before compiling. Flags follow the Python:
// "i" where it had re.I, "" where it had none. Keep this file ASCII: write \uXXXX escapes.
const W = String.raw`\p{L}\p{N}_`;
const S = String.raw`\t\n\v\f\r\x1c-\x1f \x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000`;
const WORD = `[${W}]`;
const SWAP = {
  w: [WORD, W],
  W: [`[^${W}]`, null],
  s: [`[${S}]`, S],
  d: [String.raw`\p{Nd}`, String.raw`\p{Nd}`],
  b: [`(?:(?<=${WORD})(?!${WORD})|(?<!${WORD})(?=${WORD}))`, null],
};
function py(src, flags = "i") {
  let out = "", inClass = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === "\\") {
      const n = src[++i];
      const swap = SWAP[n];
      if (swap) {
        const v = swap[inClass ? 1 : 0];
        if (v == null) throw new Error(`\\${n} inside a character class is not ported`);
        out += v;
      } else if (n === "'" || (n === "-" && !inClass)) out += n; // escapes Python allows and JS (u) refuses
      else out += "\\" + n;
      continue;
    }
    if (c === "[" && !inClass) {
      inClass = true;
      out += c;
      if (src[i + 1] === "^") out += src[++i];
      if (src[i + 1] === "]") { out += "\\]"; i++; }
      continue;
    }
    if (c === "]" && inClass) inClass = false;
    out += c;
  }
  return new RegExp(out, flags + "u");
}

// Python's str.strip(), str.splitlines(), len() and float(), so lines and evidence come out the same.
const PY_SPACE_ENDS = new RegExp(`^[${S}]+|[${S}]+$`, "gu");
const strip = (s) => s.replace(PY_SPACE_ENDS, "");
const stripChars = (s, chars) => {
  let a = 0, b = s.length;
  while (a < b && chars.includes(s[a])) a++;
  while (b > a && chars.includes(s[b - 1])) b--;
  return s.slice(a, b);
};
function splitLines(s) {
  const out = s.split(/\r\n|[\n\r\v\f\x1c\x1d\x1e\x85\u2028\u2029]/);
  if (out[out.length - 1] === "") out.pop();
  return out;
}
const pyLen = (s) => [...s].length;
// A Unicode digit's value: decimal digits are encoded in runs of ten, 0 to 9.
const ND = /\p{Nd}/u;
function digit(ch) {
  const cp = ch.codePointAt(0);
  let start = cp;
  while (ND.test(String.fromCodePoint(start - 1))) start--;
  return String((cp - start) % 10);
}
const num = (s) => Number(String(s).replace(/,/g, "").replace(/\p{Nd}/gu, (d) => (d >= "0" && d <= "9" ? d : digit(d))));

// ---------------------------------------------------------------- the line parsers (study's v2/qparse.py)
const MONEY = py(String.raw`(-\s*)?\$\s*([\d,]*\d(?:\.\d+)?)`, "g");
const TOTAL = py(String.raw`^\W*(grand\s*total|sub\s*-?\s*total|total)\b|\btotal\s*:?\s*$`);
const SKIP = py(String.raw`\bNTE\b|not\s+to\s+exceed|previously\s+(approved|paid)|already\s+(approved|paid)|deposit`);
const HOURS = py(String.raw`(\d+(?:\.\d+)?)\s*(?:labou?r\s+)?(?:hours?|hrs?)\b`);
const LAB = py(String.raw`labou?r|\btech|helper|technician`);
const OT = py(String.raw`\b(OT|O\.T\.?|over\s*-?\s*time|after\s*-?\s*hours?|afterhours|weekend|night|emergency)\b`);
const HOL = py(String.raw`\bholiday`);
const TECHN = py(String.raw`\btech(?:nician)?\s*#?\s*(\d)\b`);
const HELPER = py(String.raw`\bhelper\b`);
const MULT = py(String.raw`(?:x\s*(\d)\s*(?:techs?|technicians|men|workers)|(\d)\s*(?:techs|technicians|men|workers)\b)`);
const TRIP = py(String.raw`\btrip\b|service\s+call|mobili[sz]ation`);
const TAX = py(String.raw`\btax\b`);
const BARE = py(String.raw`(?<![-\d./x"])(\d{1,3}(?:,\d{3})*\.\d{2}|\d+\.\d{2})\s*$`, "");
const EMPTY = py(String.raw`\$\s*$`, "");
const POSTFIX = py(String.raw`()(?<![\d.])(\d[\d,]*(?:\.\d+)?)\s*\$`, "g");
const NEG = py(String.raw`\b(discount|credit|rebate|refund)\b`);
const PAREN = py(String.raw`\(\s*\$\s*[\d,.]+\s*\)`, "");
const LETTER = /[A-Za-z]/;
const TOTAL_INCURRED = py(String.raw`total\s+incurred`);
const FEES = [
  ["snake", py(String.raw`\bsnak`)], ["jetter", py(String.raw`hydro\s*-?\s*jet|\bjett?(?:er|ing)\b`)],
  ["camera", py(String.raw`\bcamera`)], ["septic truck", py(String.raw`septic|vac(?:uum)?\s*truck|pump\s*truck`)],
  ["jackhammer", py(String.raw`jack\s*-?\s*hammer`)], ["leak test", py(String.raw`leak\s*test`)],
  ["lift", py(String.raw`scissor|boom\s*lift|bucket\s*truck|\blift\b`)],
  ["disposal", py(String.raw`dispos`)], ["shipping", py(String.raw`shipping|freight|delivery\s+fee`)],
];
// The last match of a global pattern (Python's finditer()[-1]). The global patterns are only used
// through matchAll and replace, never test or exec, so no lastIndex is carried between calls.
const lastMatch = (re, s) => { let m = null; for (m of s.matchAll(re)); return m; };

// Every line with an amount: kind T total, I item, S skipped (NTE, deposit), E empty amount.
// A bare trailing amount with 2 decimals and no $ ("Concrete bag 80lb 275.15") counts as one.
function moneyLines(text) {
  const out = [];
  for (const ln of splitLines(String(text))) {
    let m = lastMatch(MONEY, ln) || lastMatch(POSTFIX, ln);
    if (!m) {
      if (EMPTY.test(ln)) { out.push({ kind: "E", amt: 0, label: strip(ln) }); continue; }
      const b = BARE.exec(ln);
      if (!b || !LETTER.test(ln.slice(0, b.index))) continue;
      const label = strip(ln.slice(0, b.index));
      out.push({ kind: TOTAL.test(label) ? "T" : "I", amt: num(b[1]), label });
      continue;
    }
    let amt = num(m[2]);
    const label = strip(ln.slice(0, m.index));
    if (m[1] || (!TOTAL.test(label) && (NEG.test(label) || PAREN.test(ln)))) amt = -Math.abs(amt);
    out.push({ kind: TOTAL.test(label) ? "T" : SKIP.test(ln) ? "S" : "I", amt, label });
  }
  return out;
}

// Lines with hours, a labour word and an amount. Only the fields the rules read are kept.
function labourLines(text) {
  const out = [];
  for (const ln of splitLines(String(text))) {
    if (TOTAL_INCURRED.test(ln)) continue;
    const m = lastMatch(MONEY, ln);
    if (!m || TOTAL.test(ln.slice(0, m.index))) continue;
    const h = HOURS.exec(ln);
    if (!h || !LAB.test(ln)) continue;
    const hours = num(h[1]);
    if (hours <= 0) continue;
    const mm = MULT.exec(ln);
    const tn = TECHN.exec(ln);
    out.push({
      hours: hours * (mm ? num(mm[1] || mm[2]) : 1),
      ot: OT.test(ln) && !HOL.test(ln), hol: HOL.test(ln),
      tech: tn ? num(tn[1]) : HELPER.test(ln) ? 2 : null, helper_word: HELPER.test(ln),
    });
  }
  return out;
}

function tripLines(text) {
  const out = [];
  for (const ln of splitLines(String(text))) {
    const m = lastMatch(MONEY, ln);
    if (!m || !TRIP.test(ln) || TOTAL.test(ln.slice(0, m.index))) continue;
    out.push({});
  }
  return out;
}

function feeLines(text) {
  const out = [];
  for (const ln of splitLines(String(text))) {
    const m = lastMatch(MONEY, ln);
    if (!m) continue;
    const label = ln.slice(0, m.index);
    if (TOTAL.test(label) || HOURS.test(ln)) continue;
    const hit = FEES.find(([, re]) => re.test(label));
    if (hit) out.push({ fee: hit[0] });
  }
  return out;
}

// ---------------------------------------------------------------- the job type (study's jobtypes.py, sections.py)
// Rule C2-PLB-15 only covers small-fixture job types. The study typed each quote from its fault
// sentence ("Tech Reported that ..."), falling back to the scope steps; this is the same typing.
const NO_REPAIR = "No repair quoted (billing only, no access, done by others)";
const NOREPAIR = py(String.raw`^(bill(ed)?\s+for\s+incur|bfi\b|bf1\b|0\s+charges?|no\s+charge|zero\s+charge|invoice\b|incurred\b|charge\b|`
  + String.raw`trip\s*(&|and)\s*assessment|canceled|cancelled)`
  + String.raw`|done\s+by\s+(someone|another)|by\s+another\s+(vendor|service|tech)|another\s+vendor|someone\s+else|`
  + String.raw`did\s+not\s+(authorize|allow)|didn.?t\s+(allow|want)|not\s+authori[sz]ed|no\s+issue|nothing\s+wrong|`
  + String.raw`has\s+been\s+resolved|already\s+(done|turned|fixed|resolved|repaired)|city\s+issue|are\s+working|`
  + String.raw`bill\s+for\s+incur|\bbfi\b`);
const TYPES = [
  ["Backflow preventer", py(String.raw`back\s*-?\s*flow|\brpz\b|\brp\s+device|double\s+check|\bdcva\b|\bpvb\b|vacuum\s+breaker|cross\s*-?\s*connection`)],
  ["Grease trap / interceptor", py(String.raw`grease\s*(trap|interceptor)|\binterceptor\b`)],
  ["Ice machine / beverage / filtration", py(String.raw`ice\s+machine|ice\s+maker|dishwasher|coffee|beverage|soda|water\s+filter|filtration|`
    + String.raw`softener|reverse\s+osmosis|\bro\b|diversion\s+kit`)],
  ["Septic / lift station / pumps", py(String.raw`septic|lift\s+station|ejector|sump|sewage\s+pump|\bpump\b|holding\s+tank|cesspool|leach`)],
  ["Water heater", py(String.raw`water\s+heater|\bwh\b|tankless|no\s+hot\s+water|hot\s+water\s+(is\s+)?not|boiler|booster\s+heater|`
    + String.raw`expansion\s+tank|t\s*&\s*p|relief\s+valve|mixing\s+valve|recirc|heating\s+element`)],
  ["Gas line", py(String.raw`(?<!sewer )\bgas\b`)],
  ["Drinking fountain / bottle filler", py(String.raw`(water|drinking)\s+fountain|bottle\s+fill|\bfountain\b|water\s+cooler|\bbubbler|water\s+dispenser`)],
  ["Garbage disposal", py(String.raw`garbage\s+disposal|disposal\s+unit|disposer|food\s+waste|insinkerator|\bthe\s+disposal\s+(is|has|was)\b|garbage`)],
  ["Odor / sewer gas", py(String.raw`^(?!.*(clog|block|backed\s*up|back(ing)?\s*up|backup|stopp|slow|not\s+draining|overflow|snake|jett?ing|hydro)).*(odor|odour|smell|sewer\s+gas)`)],
  ["Drain / sewer stoppage", py(String.raw`clog|backed\s*up|back(ing)?\s*up|backup|stopp(ed|age)|block(ed|age)|slow(ly)?\s+drain|drain(s|ing)?\s+slow|`
    + String.raw`not\s+draining|won.?t\s+drain|doesn.?t\s+drain|overflow|over\s*flow|sewer|main\s*line|snake|`
    + String.raw`hydro\s*-?\s*jet|jett?ing|camera|standing\s+water|flood`)],
  ["Toilet / urinal", py(String.raw`toilet|urinal|flush|commode|water\s+closet|\bwc\b|wax\s+ring|fill\s+valve|flapper|closet\s+flange|bowl`)],
  ["Sink / faucet", py(String.raw`faucet|sink|\btap\b|spray(er)?\s+valve|pre\s*-?\s*rinse|lavatory|\blav\b|hand\s+wash|eye\s*wash|shower|\btub\b|`
    + String.raw`hose\s+bibb?|spigot|spicket|wall\s+hydrant|hydrant|nob|knob`)],
  ["Leak / pipe / valve / water supply", py(String.raw`leak|pipe|piping|valve|water\s+line|supply\s+line|no\s+water|low\s+(water\s+)?pressure|`
    + String.raw`water\s+pressure|burst|broke|frozen|freez|winteriz|shut\s*-?\s*off|meter|main\s+water|`
    + String.raw`water\s+main|drip|water\s+is\s+coming|water\s+intrusion|extraction`)],
  ["Drain fixtures (floor drain, cleanout, trap)", py(String.raw`floor\s+drain|cleanout|clean\s*-?\s*out|p\s*-?\s*trap|\btrap\b|drain`)],
  ["Preventive maintenance / inspection", py(String.raw`preventive|preventative|\bpm\b|maintenance|inspect|survey|assessment`)],
  [NO_REPAIR, NOREPAIR],
];

const SEC = {
  fault: py(String.raw`^(?:tech(nician)?\s+reported|tech\s+found|technician\s+found|reported\s+that)`, ""),
  req: py(String.raw`^required\s+is\s+to\b`, ""),
  reqHead: py(String.raw`^required\s+is\s+to\s*:?\s*`),
  incurred: py(String.raw`^(?:(total\s+)?incurred\s*:?)`, ""),
  specs: py(String.raw`^specs?\s*:`, ""),
  additional: py(String.raw`^additional(\s+repair)?\s*:?\s*$`, ""),
  materials: py(String.raw`^(materials?|parts?)(\s*(and|&)\s*(materials?|parts?|equipment))?\s*:?\s*$`, ""),
  labor: py(String.raw`^labou?r\s*:?\s*$`, ""),
  total: py(String.raw`^(?:(grand\s+)?total|sub\s*-?\s*total)`, ""),
};
const NORM_MONEY = py(String.raw`\$\s*[\d,]+(\.\d+)?`, "g");
const NORM_OTHER = py(String.raw`[^a-z0-9&/+\-\. ]+`, "g");
const NORM_SPACE = py(String.raw`\s+`, "g");
const norm = (s) => stripChars(s.toLowerCase().replace(NORM_MONEY, " ").replace(NORM_OTHER, " ").replace(NORM_SPACE, " "), " .-");
const FAULT_LEAD = py(String.raw`^(tech(nician)?\s+(reported|found)\s+(that\s+)?)`, "");

// The quote's fault sentence and scope steps, as the study's template reader split them.
function sectionsOf(text) {
  let sec = null;
  const fault = [], steps = [];
  for (const ln of splitLines(String(text))) {
    const s = strip(ln), low = s.toLowerCase();
    if (SEC.fault.test(low)) { sec = "fault"; fault.push(s); continue; }
    if (SEC.req.test(low)) { sec = "steps"; const rest = s.replace(SEC.reqHead, ""); if (rest) steps.push(rest); continue; }
    if (SEC.incurred.test(low)) { sec = "incurred"; continue; }
    if (SEC.specs.test(low)) { sec = "specs"; continue; }
    if (SEC.additional.test(low)) { sec = "additional"; continue; }
    if (SEC.materials.test(low)) { sec = "materials"; continue; }
    if (SEC.labor.test(low)) { sec = "labor"; continue; }
    if (SEC.total.test(low)) { sec = null; continue; }
    if (!s) { if (sec === "fault") sec = null; continue; }
    if (sec === "fault") fault.push(s);
    else if (sec === "steps") steps.push(s);
  }
  return { fault: fault.join(" "), steps };
}

// The Plumbing job type of a quote, as the study typed it (first match wins).
export function jobTypeOf(quote) {
  const text = String(quote ?? "");
  const d = sectionsOf(text);
  const fault = norm(d.fault).replace(FAULT_LEAD, "");
  const first = strip(text) ? norm(splitLines(strip(text))[0]) : "";
  if (!fault && first && NOREPAIR.test(first)) return NO_REPAIR;
  for (const [src, txt] of [["fault", fault], ["steps", d.steps.join(" ")]]) {
    if (!txt) continue;
    const hit = TYPES.find(([name, re]) => re.test(txt) && !(src === "steps" && name === NO_REPAIR));
    if (hit) return hit[0];
  }
  return "Unclassified";
}

// ---------------------------------------------------------------- the quote split into lines (c2_plumbing.parse)
// One record per non-empty line: its text, the list block it sits in, and for priced lines its
// kind (lab, trip, fee, tax, item, total, skip), amount and label. A new block starts at every
// total line, every reported fault, every Incurred / Additional heading and every Day / Visit /
// Option heading; the duplicate rules compare lines inside one block only. nf counts the faults
// reported since the last total: how many scopes one priced list may cover.
const H_INC = py(String.raw`^\W*(incurred(\s+cost)?|bfi|bill\s+for\s+incurred)\s*:?\s*$`);
const H_TOTINC = py(String.raw`^\W*total\s+incurred\b`);
const H_ADD = py(String.raw`^\W*(additional(\s+repairs?)?(\s+needed)?|repairs?|additional\s+quote\s*\d*)\s*(\([^)]*\))?\s*:?\s*$`);
const H_SUB = py(String.raw`^\W*(labou?r|materials?|parts?(\s*(and|&)\s*materials?)?|fees?(\s*(and|&)\s*equipment)?|`
  + String.raw`equipment(\s*(and|&)\s*(fees?|materials?))?|materials?\s*(and|&)\s*fees?|specs?)\s*:?\s*$`);
const H_DAY = py(String.raw`^\W*(day|visit|week|phase|option|scope|quote|toilet|urinal|sink|unit)\s*#?\s*(\d+|[a-d]\b|one|two|three)`);
const H_TOTAL = py(String.raw`^\W*(grand\s+)?total\b|^\W*sub\s*-?\s*total`);
const H_FAULT = py(String.raw`^\W*(the\s+)?(tech(nician)?\s*(reported|found|report)|reported\s+that|technician\'?s?\s+report)`);
const LAB2 = py(String.raw`(\d+(?:\.\d+)?)\s*(?:labou?r\s+)?(?:ot\s+|o\.t\.?\s+|overtime\s+)?(?:hours?|hrs?)\b`);
const H_NOTE = py(String.raw`^\W*(notes?|please\s+note|note\s+to\s+(the\s+)?customer)\b`);
const H_REQ = py(String.raw`^\W*(\w+\s+visit,?\s+)?(required|requires)\s+(is\s+)?to\b`);
const LABW = py(String.raw`labou?r|\btech|helper|technician`);
const HELPER_WORD = py(String.raw`helper`);
const OT_WORD = py(String.raw`\bot\b|o\.t\.|overtime|after`);
const HOLIDAY = py(String.raw`holiday`);
const NOT_TRIP = py(String.raw`trip\s+lever|\blever\b|trip\s+(seel|seal)|material`);

function parse(quote) {
  const recs = [];
  let blk = 0, note = false, nf = 0;
  for (const ln of splitLines(quote)) {
    const s = strip(ln).replace(/\xa0/g, " ");
    if (!s) continue;
    if (H_DAY.test(s) || H_FAULT.test(s)) blk++;
    if (H_NOTE.test(s)) note = true;
    else if (H_FAULT.test(s) || H_REQ.test(s) || H_INC.test(s) || H_ADD.test(s) || H_SUB.test(s)) note = false;
    if (H_FAULT.test(s)) nf++;
    const r = { text: s, src: strip(ln), blk, kind: null, note, nf };
    if (H_INC.test(s)) { blk++; r.kind = "head"; r.blk = blk; recs.push(r); continue; }
    if (H_TOTINC.test(s)) { r.kind = "total"; recs.push(r); blk++; nf = 0; continue; }
    if (H_ADD.test(s)) { blk++; r.kind = "head"; r.blk = blk; recs.push(r); continue; }
    if (H_SUB.test(s)) { r.kind = "head"; recs.push(r); continue; }
    const m = moneyLines(s)[0];
    if (m) {
      r.amt = m.amt; r.label = m.label;
      if (m.kind === "T" || H_TOTAL.test(s)) r.kind = "total";
      else if (m.kind === "S" || m.kind === "E") r.kind = "skip";
      else {
        const lab = labourLines(s)[0];
        const h2 = LAB2.exec(m.label);
        if (lab) Object.assign(r, { kind: "lab", hours: lab.hours, tech: lab.tech, helper: lab.helper_word || lab.tech === 2, ot: lab.ot });
        else if (h2 && LABW.test(m.label) && m.amt > 0) Object.assign(r, { kind: "lab", hours: num(h2[1]), tech: null, helper: HELPER_WORD.test(s), ot: OT_WORD.test(s) });
        else if (tripLines(s).length && !NOT_TRIP.test(s)) r.kind = "trip";
        else if (feeLines(s).length) Object.assign(r, { kind: "fee", fee: feeLines(s)[0].fee });
        else r.kind = TAX.test(m.label) ? "tax" : "item";
      }
    }
    recs.push(r);
    if (r.kind === "total") { blk++; nf = 0; }
  }
  return recs;
}

// ---------------------------------------------------------------- helpers over the parsed lines
const FAULT = H_FAULT;
const unpriced = (P) => P.filter((r) => r.kind === null);
const steps = (P) => P.filter((r) => r.kind === null && !FAULT.test(r.text));
const items = (P) => P.filter((r) => r.kind === "item" && !feeType(r));
const labs = (P) => P.filter((r) => r.kind === "lab");
const first = (re, recs) => recs.find((r) => re.test(r.text)) || null;
const anywhere = (re, P) => P.some((r) => re.test(r.text));

const GD = py(String.raw`garbage\s+disposal|disposal\s+unit|disposer|disposable|in-?sink`);
const FEE_T = [
  ["jetter", py(String.raw`hydro|\bjet\b|jett|jetting`)],
  ["snake", py(String.raw`\bsna?ke|sanke|sanking|snakng|snaking|sectional|\bauger|rooter`)],
  ["camera", py(String.raw`camera|\bcam\b|video`)],
  ["vacuum", py(String.raw`vac+u+m|vaccum|\bvac\b|septic|pump(ing)?\s+truck|grease\s+truck`)],
  ["jackhammer", py(String.raw`jack\s*-?\s*hammer`)],
  ["saw", py(String.raw`\bsaw\b`)],
  ["disposal", py(String.raw`dispos|\bhaul|\bdump\b`)],
  ["shipping", py(String.raw`shipping|freight|delivery`)],
  ["leak test", py(String.raw`leak\s+(test|detect|inspect)`)],
  ["backflow test", py(String.raw`backflow\s+(pressure\s+)?test`)],
  ["lift", py(String.raw`scissor|boom\s+lift|\blift\b|scaffold`)],
  ["permit", py(String.raw`permit`)],
  ["solder", py(String.raw`solder|braz|weld`)],
];
const FEEWORD = py(String.raw`\bfees?\b|rental|\btruck\b|\bcharge\b`);
const BARE_EQUIP = py(String.raw`^\W*(qty\s*\d+\s*-?\s*)?(hydro(\s*-?\s*jet\w*)?|jetter|jetting|camera(\s+inspection)?|snake|snaking|vacuum|`
  + String.raw`septic\s+truck|jack\s*-?\s*hammer|scissor\s+lift|disposal|shipping)\W*$`);

// The fee kind of a priced line, or null: the fee parser first, then fee-worded or bare equipment item lines.
function feeType(r) {
  if (r.kind !== "fee" && r.kind !== "item") return null;
  const lab = r.label || "";
  if (GD.test(lab)) return null;
  if (r.kind === "item" && !(FEEWORD.test(lab) || BARE_EQUIP.test(lab))) return null;
  const hit = FEE_T.find(([, re]) => re.test(lab));
  if (hit) return hit[0];
  return r.kind === "fee" ? r.fee : "other fee";
}
const fees = (P) => P.map((r) => [feeType(r), r]).filter(([k]) => k);

const VISIT = py(String.raw`\b(1st|2nd|3rd|first|second|third|next|another|return|re-?visit|follow\s*-?\s*up|visit|day\s*\d|trip\s*#?\s*\d|\(\s*\d\s*\)|`
  + String.raw`x\s*\d|\d\s*x\b|per\s+day|/\s*day|each)\b`);

// toilets
const STOPQ = String.raw`(?:for|of|on|to|from|in|at|with|by|around|bolts?|screws?|hardware|mounting|wax|rings?|seats?|supply|water|connectors?|lines?|`
  + String.raw`valves?|handles?|levers?|flappers?|caps?|parts?|kits?|tanks?|sealant|caulk|silicone|grout|and\s+reset|p-?traps?|traps?)`;
const QUAL = String.raw`(?:(?!${STOPQ}\b)[\w.\-/"#()]+\s+){0,6}?`;
const NOTPART_T = String.raw`(?!\s*(seat|handle|lever|flapper|tank|flange|bolt|wax|supply|flush|fill|paper|ring|part|kit|valve|gasket|repair|cover|lid|chain|`
  + String.raw`cap|shim|spud|base|caulk|seal|anchor|bracket|line|hose|dispenser|pump|descal|partition|grab|brush|plunger|auger|snake|room|area|stall|`
  + String.raw`cartridge|bladder|mechanism|system|button|sensor|accessor|drain|clog|jet|lock|door|fan|light|sign|water|hardware|screw|connector|`
  + String.raw`trip|riser|hinge|assembl|internal|component|insides?|mounting|floor\s+(seal|gasket|ring|bolt|flange)))`;
const NOTRE = String.raw`(?<!re)(?<!re-)(?<!re\s)`;
const NEW_TOILET = py(String.raw`${NOTRE}\b(?:install|replace|replacement\s+of)\s+${QUAL}(toilets?|water\s+closets?|commodes?|toilet\s+bowls?)\b${NOTPART_T}`);
const TOILET_ITEM = py(String.raw`\b(toilets?|water\s+closets?|commodes?|toilet\s+bowls?)\b${NOTPART_T}`);
const TOILET_ITEM_X = py(String.raw`descal|cartridge|flapper|dispenser|pump|auger|partition|paper|grab|plunger|brush|bladder|seat|handle|lever|wax|flange|bolt|`
  + String.raw`repair|kit|chain|clean|gasket|labou?r|hours?|tankless|screw|cap\b|sensor`);
const WALLHUNG = py(String.raw`wall[\s-]*(hung|mount)|carrier|in[\s-]*wall|floating`);
const WAX = py(String.raw`\bwax|toilet\s+seal|closet\s+seal|bowl\s+gasket|sani[\s-]*seal|flange\s+(seal|gasket)|seal\s+ring|toilet\s+gasket|closet\s+gasket|`
  + String.raw`perfect\s+seal|bowl\s+seal|toilet\s+ring|(new|floor|base|toilet)\s+seals?\b|\bwas\s+rings?`);
const REMOUNT = py(String.raw`\b(remount|reinstall|re-install|re-?set|re-?seat|put\s+(it\s+)?back|re-?attach|set\s+back|reassemble|mount\s+back|install\s+back)`);
const NOTPART_P = String.raw`(?!\s*(seat|tank|handle|lever|flapper|flush|bolt|hardware|supply|paper|partition|dispenser|lid|cover|cap|hinge|fill|valve|`
  + String.raw`mechanism|kit|parts?|chain|water|line|sensor))`;
const TW = String.raw`(toilets?|commodes?|water\s+closets?|toilet\s+bowls?)\b`;
const PULL = py(String.raw`\b(dismount|remove|pull|lift|take\s+off|detach|uninstall)\w*\s+(and\s+\w+\s+)?(the\s+|both\s+|all\s+|\(?\d+\)?\s+|two\s+)?(\w+\s+)?${TW}${NOTPART_P}`);
const RESET = py(String.raw`\b(remount|reinstall|re-install|re-?set|re-?seat|put\s+back|re-?attach|set\s+back|reassemble|mount\s+back|install\s+back)\w*\s+`
  + String.raw`(and\s+\w+\s+)?(the\s+|both\s+|all\s+|\(?\d+\)?\s+|two\s+)?(\w+\s+)?${TW}${NOTPART_P}|${TW}\s+back\s+(in\s+place|on)`);
const DISPOSE = py(String.raw`dispos|haul|recycl|take\s+away`);
const NEW_WORD = py(String.raw`\bnew\b`);
const TOILET_BACK = py(String.raw`\b(toilets?|commodes?)\s+back\b`);
const NEW_NEAR_TOILET = py(String.raw`\b(new|replace\w*)\b[^.;]{0,40}\b(toilets?|commodes?|water\s+closets?)\b`);

// The text of a new floor toilet (a scope step or a priced fixture line), or null. Wall-hung jobs are left out.
function newToilet(P) {
  if (anywhere(WALLHUNG, P)) return null;
  const st = steps(P).filter((r) => NEW_TOILET.test(r.text) && !(REMOUNT.test(r.text) && !NEW_WORD.test(r.text))
    && !TOILET_BACK.test(r.text) && NEW_NEAR_TOILET.test(r.text));
  const it = items(P).filter((r) => TOILET_ITEM.test(r.label) && !TOILET_ITEM_X.test(r.label));
  return [...st, ...it][0]?.text ?? null;
}

// water heaters
const STOPW = String.raw`(?:for|of|on|to|from|in|at|with|by|into|hardware|mounting|valves?|shut|dedicated|connectors?|lines?|pan|kits?|parts?|breaker|`
  + String.raw`wires?|elements?|thermostats?|flex|expansion|drain|relief|vent|pipes?|copper|portable|butane|propane|space)`;
const QUALW = String.raw`(?:(?!${STOPW}\b)[\w.\-/"#()]+\s+){0,6}?`;
const NOTPART_W = String.raw`(?!\s*(element|thermostat|drain|pan|connector|flex|kit|tee|valve|part|anode|igniter|thermocouple|sensor|pilot|control|limit|switch|`
  + String.raw`vent|breaker|wire|shut|expansion|stand|strap|hardware|fitting|supply|line|pipe|nipple|isolation|pump|base|blanket|cabinet|room|closet))`;
const NEW_WH = py(String.raw`${NOTRE}\b(?:install|replace|replacement\s+of)\s+${QUALW}(water\s+heaters?|tankless(\s+water\s+heaters?)?|heaters?)\b${NOTPART_W}`);
const WH_ITEM = py(String.raw`(water\s+heat[a-z]*|tankless|\bheaters?\b)${NOTPART_W}`);
const WH_ITEM_X = py(String.raw`element|thermostat|drain|pan|connector|flex|kit|tee|valve|descal|restock|flush|tube|part|anode|igni|thermocouple|sensor|pilot|`
  + String.raw`control|limit|switch|vent|labou?r|hours?|toilet|strap|stand|gauge|breaker|wire|insulat|blanket|heat\s+tape|trace|space|`
  + String.raw`turbo|butane|propane|portable|backflow|pump|base`);

function newHeater(P) {
  const st = steps(P).filter((r) => NEW_WH.test(r.text));
  const it = items(P).filter((r) => WH_ITEM.test(r.label) && !WH_ITEM_X.test(r.label));
  return [...st, ...it][0]?.text ?? null;
}

// backflow
const NOTPART_B = String.raw`(?!\s*(repair|rebuild|kit|test|cover|bag|cage|enclosure|blanket|box|parts?|check\s+valve|gasket|seal|spring|disc|module|`
  + String.raw`relief\s+valve\s+kit|insulat|heat|valves?\b))`;
const NEW_BF = py(String.raw`${NOTRE}\b(?:install|replace|replacement\s+of)\s+${QUAL}(back\s*-?\s*flow(\s+(preventers?|preventors?|assembl(y|ies)|devices?))?|`
  + String.raw`rpz|reduced\s+pressure(\s+zone)?(\s+(assembly|backflow))?|double\s+check(\s+valve)?\s+assembly|dcva|pvb)\b${NOTPART_B}`);
const BF_ITEM = py(String.raw`back\s*-?\s*flow\s*(preventers?|preventors?|assembl(y|ies)|devices?)|^\W*(qty\s*\d+\s*-?\s*)?(\d+\s*(in(ch)?|")\s*)?back\s*-?\s*flow\s*$|`
  + String.raw`\brpz\b|reduced\s+pressure\s+(zone|principle|assembly)|double\s+check\s+(valve\s+)?assembly|\bdcva\b|\bpvb\b`);
const BF_ITEM_X = py(String.raw`repair|rebuild|kit|test|cover|bag|cage|enclosure|blanket|box|\bpart|gasket|seal|spring|disc|module|insulat|heat|labou?r|`
  + String.raw`hours?|hammer\s+arrest|expansion`);
const BF_TEST = py(String.raw`back\s*-?\s*flow\s+(\w+\s+)?(test|certif)|test\w*\s+(\w+\s+){0,7}(back\s*-?\s*flow|assembl|device|rpz)|certif|tester|`
  + String.raw`test\s+equipment|test\s+(the\s+)?check\s+valves?|relief\s+valve\s+operation|to\s+be\s+tested|`
  + String.raw`test\s+(kit|gauge|report)|(city|water\s+(department|authority|district)|inspector)\w*\s+(\w+\s+){0,3}(inspect|test|approv)|`
  + String.raw`(pre|post)[\s-]*inspection`);
const OTHERV = py(String.raw`(another|other|different)\s+vendor|done\s+by\s+(an)?other|no\s+longer\s+(needed|required)|cancel+ed|`
  + String.raw`(was|were|had\s+been)\s+(already\s+)?replaced\s+(when|before|by)|already\s+(been\s+)?replaced`);

function newBackflow(P) {
  const st = steps(P).filter((r) => NEW_BF.test(r.text));
  const it = items(P).filter((r) => BF_ITEM.test(r.label) && !BF_ITEM_X.test(r.label));
  return [...st, ...it][0]?.text ?? null;
}

// concrete and excavation
const NOTE = py(String.raw`^\W*(note|option|please\s+note|\*)|\boption\s*\d|would\s+(need|require)|may\s+(need|require)|if\s+needed|not\s+included|recommend`);
const BREAK = py(String.raw`jack\s*-?\s*hammer|\bbreak\w*\s+(up\s+|open\s+|through\s+|out\s+)?(the\s+|a\s+)?(\w+\s+)?(concrete|slab|cement)|`
  + String.raw`(concrete|slab)\s+saw|saw\s*-?\s*cut\w*\s+(\w+\s+){0,2}(concrete|slab|floor)|\bcut\w*\s+(\w+\s+){0,3}(concrete|slab)\b|`
  + String.raw`demo\w*\s+(\w+\s+){0,2}(concrete|slab)`);
const DIG = py(String.raw`\b(excavat|dig)\w*\b[^.;\n]{0,60}\b(pipe|piping|line|leak|valve|meter|sewer|drain|main|lateral|cleanout|backflow|break)`);
const RESTORE_STEP = py(String.raw`\bpour|patch|\b(re-?)?pav(e|ing)|put\s+(\w+\s+){0,2}(dirt|soil|ground|sand|gravel)\s+back|cover\w*\s+back|\bbury|restor\w*\s+(\w+\s+){0,3}(floor|concrete|slab|surface|area|ground|grade|opening|sidewalk|asphalt)|`
  + String.raw`back\s*-?\s*fill|re-?fill|\bfill\w*\s+(\w+\s+){0,3}(hole|trench|area|opening|excavat|gravel|sand|dirt|soil|concrete|ground)|`
  + String.raw`compact|resurfac|re-?concret|close\s+(\w+\s+){0,2}(floor|opening|trench|hole|ground)|cover\s+(\w+\s+){0,3}(trench|hole|opening|excavat|pipes?)|`
  + String.raw`level\s+(\w+\s+){0,2}(floor|concrete|surface|ground)|finish\s+(\w+\s+){0,2}concrete|refinish|re-?tile|install\s+(\w+\s+){0,2}tiles?`);
const RESTORE_ITEM = py(String.raw`concrete|cement\s+(mix|patch|bag)|mortar|quikrete|rebar|patch|grout|asphalt|gravel|sand\b|tiles?\b|thinset|leveler|`
  + String.raw`bags?\s+of`);
const SLAB_WORD = py(String.raw`concrete|slab`);
const FUTURE = py(String.raw`\b(will|would|may|might|could|should)\b`);

// [evidence text, kind] for broken concrete or dug ground in the written scope, or a jackhammer or
// concrete saw fee. Notes, options and future-tense lines are not work done.
function brokenGround(P) {
  const fe = fees(P).filter(([k, r]) => k === "jackhammer" || (k === "saw" && SLAB_WORD.test(r.text))).map(([, r]) => r);
  if (fe.length) return [fe[0].text, "concrete"];
  const S2 = steps(P).filter((r) => !r.note && !NOTE.test(r.text) && pyLen(r.text) <= 160 && !FUTURE.test(r.text));
  const b = first(BREAK, S2);
  if (b) return [b.text, "concrete"];
  const d = first(DIG, S2);
  if (d) return [d.text, "dig"];
  return null;
}
const restored = (P) => steps(P).some((r) => RESTORE_STEP.test(r.text)) || items(P).some((r) => RESTORE_ITEM.test(r.label));

// ---------------------------------------------------------------- the rules
// Each returns [message, evidence text] or null.
function rToiletWax(P) {
  const ev = newToilet(P);
  if (ev && !anywhere(WAX, P) && !anywhere(OTHERV, P)) return ["Toilet replaced but no new wax ring (or toilet seal) is quoted as a line or a step.", ev];
  return null;
}

const PULLWHY = py(String.raw`clog|snake|snaking|jet|auger|drain|\bline|camera|block|stoppage|back(ed|ing|s)?\s+up|flange|bolt|floor|tile|base|leak|`
  + String.raw`pipe|loose|wobbl|rock|odou?r|smell|sewer|obstruct|overflow`);
const INTANK = py(String.raw`eco\s*-?\s*flush|flush\s*mate|pressure[\s-]+assist`);

function rToiletResetWax(P) {
  if (newToilet(P) || anywhere(WALLHUNG, P) || anywhere(INTANK, P)) return null;
  const S2 = steps(P);
  const pull = first(PULL, S2), reset = first(RESET, S2);
  if (!(pull && reset) || !anywhere(PULLWHY, P)) return null;
  if (!anywhere(WAX, P) && !anywhere(OTHERV, P)) return ["Toilet is pulled and reset but no new wax ring (or toilet seal) is quoted.", pull.text];
  return null;
}

const REPLACED = py(String.raw`replac|damaged|\bold\b|existing|leak|broken|rust|fail|not\s+work|beyond\s+repair|corrod`);
function rWhDisposal(P) {
  const ev = newHeater(P);
  if (ev && anywhere(REPLACED, P) && !anywhere(DISPOSE, P)) return ["Water heater replaced but no removal and disposal of the old heater is quoted.", ev];
  return null;
}

const HIGH = py(String.raw`ceiling[\s-]*(mounted|hung)|(in|inside|above|over)\s+(the\s+)?(drop\s+)?ceiling|\battic|mezzanine|platform|\bshelf|\bloft|`
  + String.raw`\d+\s*(ft|feet|foot)\s+(high|up|above)|elevated|above\s+(the\s+)?(\w+\s+)?(office|restroom|bathroom|room|cooler)|upper\s+floor|`
  + String.raw`second\s+floor|2nd\s+floor`);
const PAN = py(String.raw`\bpans?\b`);
function rWhPan(P) {
  if (!newHeater(P)) return null;
  const c = first(HIGH, P.filter((r) => r.kind === null));
  if (c && !anywhere(PAN, P)) return ["Water heater set above a ceiling or on a platform but no drain pan is quoted.", c.text];
  return null;
}

function rBfTest(P) {
  const ev = newBackflow(P);
  if (ev && !anywhere(BF_TEST, P) && !anywhere(OTHERV, P)) return ["Backflow assembly replaced or installed but no backflow test or certification is quoted.", ev];
  return null;
}

function rRestore(P) {
  const b = brokenGround(P);
  if (b && !restored(P)) return [`${b[1] === "concrete" ? "Concrete is broken" : "Ground is dug"} but no patch, backfill or restore step or material is quoted.`, b[0]];
  return null;
}

const SPACES = py(String.raw`\s+`, "g");
const normLabel = (s) => stripChars(String(s).toLowerCase().replace(SPACES, " "), " :-.");
const THREE_LETTERS = /[A-Za-z]{3}/;
const LABOUR_LABEL = py(String.raw`labou?r|\bhours?\b|\btech`);

// The same priced item line (same label and amount) or the same equipment fee more times in one
// list than the list has reported faults, with no visit, day or quantity marker on the lines.
function rDupCharge(P) {
  const count = new Map();
  for (const r of P) {
    if ((r.kind !== "item" && r.kind !== "fee") || !r.label || !THREE_LETTERS.test(r.label)) continue;
    if (VISIT.test(r.text) || LABOUR_LABEL.test(r.label)) continue;
    const k = feeType(r);
    if (["other fee", "permit", "saw", "solder"].includes(k)) continue;
    const key = JSON.stringify(k ? ["fee", r.blk, k] : ["item", r.blk, normLabel(r.label), r.amt]);
    const n = (count.get(key) || 0) + 1;
    count.set(key, n);
    const faults = Math.max(1, r.nf);
    if (n > faults) {
      const what = k ? `equipment or fee (${k})` : "priced line";
      return [`The same ${what} is charged ${n} times in one list that covers ${faults} reported fault(s), with no second visit stated.`, r.text];
    }
  }
  return null;
}

// The same tech's labour line (same tech number, hours, overtime and amount) more times in one
// list than the list has reported faults, with no other tech on those hours in the list.
function rDupLabour(P) {
  const by = new Map();
  for (const r of labs(P)) {
    if (r.tech == null || VISIT.test(r.text)) continue;
    const key = JSON.stringify([r.blk, r.tech, r.hours, r.ot, r.amt]);
    (by.get(key) || by.set(key, []).get(key)).push(r);
  }
  for (const L of by.values()) {
    const { blk, tech, hours } = L[0];
    if (L.length <= Math.max(1, L[L.length - 1].nf)) continue;
    const others = labs(P).filter((r) => r.blk === blk && r.hours === hours && r.tech !== tech);
    if (!others.length) return [`The same labour line (Tech ${tech}, same hours) appears ${L.length} times in one list and no other tech is on those hours.`, L[1].text];
  }
  return null;
}

const SECOND_VISIT = py(String.raw`\bday\s*\d|\bvisit|return|second|2nd|\(2\)|trip\s*#?\s*2|another\s+trip|re-?visit|follow\s*-?\s*up|next\s+day|`
  + String.raw`came\s+back|went\s+back|trips`);
function rTwoTrips(P) {
  const tr = P.filter((r) => r.kind === "trip");
  if (tr.length < 2) return null;
  const by = new Map();
  for (const r of tr) (by.get(r.blk) || by.set(r.blk, []).get(r.blk)).push(r);
  const same = [...by.values()].find((v) => v.length >= 2);
  if (!same) return null;
  if (P.filter((r) => r.kind === null && FAULT.test(r.text)).length >= 2) return null;
  if (anywhere(SECOND_VISIT, P)) return null;
  return ["Two trip charges in one list but the quote describes one visit.", same[1].text];
}

const FEE_NEEDS = {
  camera: py(String.raw`camera|video|\bcctv\b|locat|scope|identify\w*\s+(\w+\s+){0,3}(source|cause)|check\w*\s+(the\s+)?(\w+\s+){0,2}(drain\s+)?lines?\b|pipe\s+burst|trenchless|\bliner\b|lining`),
  jetter: py(String.raw`hydr|jet|clean(ed)?\s+lines|clean\w*\s+(the\s+)?(\w+\s+)?(pipes?|lines?)\b`),
  snake: py(String.raw`snake|snaking|\bsnack|auger|rooter|cable|sectional|unclog|clear\w*\s+(\w+\s+){0,2}(line|drain|clog|stoppage|blockage)|`
    + String.raw`clean\w*\s+(the\s+)?(\w+\s+)?(pipes?|lines?|drains?)\b`),
  jackhammer: py(String.raw`jack\s*-?\s*hammer|concrete|slab|break|excavat|demo`),
};
function rFeeNoWork(P) {
  const U = unpriced(P).map((r) => r.text).join("\n");
  for (const [k, r] of fees(P)) {
    const re = FEE_NEEDS[k];
    if (re && !re.test(U)) return [`A ${k} fee is charged but the written scope never mentions that work.`, r.text];
  }
  return null;
}

const FULLFV = py(String.raw`(flush\s*-?\s*o?\s*meter|eco\s*flush|flushmate|pressure\s+assist\w*\s+flush\w*\s+(system|valve)|(sloan|zurn|royal|regal)\s+(\w+\s+)?flush\w*\s+(valve|system))`
  + String.raw`(?!\s*(repair|rebuild|kit|parts?|handle|diaphragm|gasket|cartridge|seal|sensor|battery|batteries|cover|lever|insides?))`);
const FVKIT = py(String.raw`(repair|rebuild|rebuilt|overhaul)\s*kit|diaphragm|inside\s+parts|internals?|guts|piston`);
const MULTI = py(String.raw`\b(qty\s*[2-9]|[2-9]\s*x\b|x\s*[2-9]\b|two|three|four|both|all\s+the|each|multiple|\(\s*[2-9]\s*\)|[2-9]\s+(toilets|urinals|flush))`);

// A new flush valve or flushometer and a rebuild kit or diaphragm for it in the same list, on a one-fixture job.
function rFvKit(P) {
  if (anywhere(MULTI, P)) return null;
  const its = items(P);
  for (const r of its) {
    if (FULLFV.test(r.label) && !FVKIT.test(r.label)) {
      const kit = its.filter((k) => k.blk === r.blk && FVKIT.test(k.label));
      if (kit.length) return ["A new flush valve or flushometer is quoted together with a rebuild kit or diaphragm for it; a new valve comes with these parts.", kit[0].text];
    }
  }
  return null;
}

// second tech on a one-fixture small-part job
const SMALL_TYPES = ["Toilet / urinal", "Sink / faucet", "Drinking fountain / bottle filler", "Leak / pipe / valve / water supply"];
const SMALL = py(String.raw`flush|flapper|fill\s+valve|handle|lever|seat|wax|flange|bolt|supply|angle\s+stop|stop\s+valve|shut\s*-?\s*off|ball\s+valve|`
  + String.raw`faucet|cartridge|aerator|stem|spout|p\s*-?\s*trap|trap|tail|drain\s+(assembly|kit|stopper|plug)|strainer|gasket|o-?ring|seal|`
  + String.raw`sealant|caulk|silicone|teflon|tape|putty|primer|glue|cement|fitting|coupling|connector|adapter|elbow|nipple|union|cap\b|`
  + String.raw`battery|batteries|sensor|solenoid|diaphragm|kit|cleaning|opener|chemical|anchor|bracket|screw|hardware|chain|spud|vacuum\s+breaker|`
  + String.raw`bubbler|regulator|filter|washer|hose|line|valve`);
const HEAVY = py(String.raw`\btoilets?\b(?!\s*(seat|handle|lever|flapper|tank\s+lever|bolt|wax|flange|supply|part|kit|valve|repair|cover))|`
  + String.raw`urinal(?!\s*(screen|cake|flush|valve|sensor|gasket|kit))|water\s+closet|\bsinks?\b(?!\s*(faucet|strainer|drain|trap|stopper))|`
  + String.raw`lavatory|basin|fountain(?!\s*(bubbler|regulator|filter|valve|part|kit))|bottle\s+filler|water\s+heater|tankless|`
  + String.raw`back\s*-?\s*flow|\bpumps?\b|\bpipes?\b|piping|concrete|drywall|tile|mop\s+sink|cabinet|counter|tank\b`);
const JUSTIFY = py(String.raw`ceiling|attic|roof|excavat|jack\s*-?\s*hammer|concrete|drywall|\bwall\b|\blift|ladder|heavy|weigh|`
  + String.raw`(two|2)\s+(techs?|technicians|men|people|persons|workers)|second\s+tech|helper\s+(is\s+)?(needed|required)|underground|crawl|`
  + String.raw`elevated|height|basement|vault|\bpit\b|trench|confined|safety|after\s*-?\s*hours|overnight|emergency|flood`);
const FIXK = [
  ["toilet", py(String.raw`\b(toilet|commode|water\s+closet)\b`)], ["urinal", py(String.raw`\burinal`)],
  ["sink", py(String.raw`\b(sink|lavatory|faucet|basin)\b`)], ["fountain", py(String.raw`fountain|bottle\s+filler|cooler`)],
];
const FIXOUT = py(String.raw`\b(remove|dismount|uninstall|take\s+out)\w*\s+(and\s+)?(dispose|discard|haul)\w*\s+(of\s+)?(the\s+)?(\w+\s+){0,3}`
  + String.raw`(sinks?|lavator\w+|basins?|fountains?|bottle\s+fillers?|coolers?|urinals?|toilets?|water\s+heaters?|cabinets?)\b`
  + String.raw`(?!\s*(seat|handle|lever|flapper|bolt|wax|flange|supply|part|kit|valve|cartridge|strainer|drain|trap|stopper|bubbler|filter|sensor|gasket))`);
const PLURAL_FIXTURES = py(String.raw`\b(toilets|urinals|faucets|sinks|fountains|fixtures|restrooms|bathrooms)\b`);

function rHelperSmall(P, jobType) {
  if (!SMALL_TYPES.includes(jobType)) return null;
  const L = labs(P);
  const t2 = L.filter((r) => (r.helper || (r.tech || 0) >= 2)
    && L.some((o) => o !== r && o.blk === r.blk && !o.helper && (o.tech || 1) !== r.tech));
  if (!t2.length) return null;
  const its = items(P);
  if (!its.length || !its.every((r) => SMALL.test(r.label) && !HEAVY.test(r.label))) return null;
  if (anywhere(JUSTIFY, P) || anywhere(MULTI, P)) return null;
  if (fees(P).some(([k]) => ["jetter", "vacuum", "jackhammer", "saw", "lift"].includes(k))) return null;
  if (unpriced(P).some((r) => PLURAL_FIXTURES.test(r.text))) return null;
  const U = unpriced(P).map((r) => r.text).join("\n");
  if (FIXK.filter(([, re]) => re.test(U)).length >= 2) return null;
  if (steps(P).some((r) => FIXOUT.test(r.text))) return null;
  return ["Second tech or helper billed on a one-fixture job that only changes small parts.", t2[0].text];
}

// The kept rules, in the study's order, with its ids, severities and statements.
const CHECKS = [
  ["C2-PLB-01", "medium", rToiletWax, "Proposed rule: a floor toilet replacement must quote a new wax ring or toilet seal."],
  ["C2-PLB-02", "medium", rToiletResetWax, "Proposed rule: when a toilet is pulled and reset (for example to snake the line), a new wax ring or toilet seal must be quoted."],
  ["C2-PLB-04", "medium", rWhDisposal, "Proposed rule: a water heater replacement must quote removal and disposal of the old heater."],
  ["C2-PLB-06", "medium", rWhPan, "Proposed rule: a water heater set above a ceiling, in an attic or on a platform needs a drain pan."],
  ["C2-PLB-07", "medium", rBfTest, "Proposed rule: a new or replaced backflow assembly must be tested and certified; quote the test."],
  ["C2-PLB-08", "high", rRestore, "Proposed rule: broken concrete (jackhammer, concrete saw) or dug ground must be patched, backfilled or restored in the same quote."],
  ["C2-PLB-10", "high", rDupCharge, "Proposed rule: the same part line or the same equipment fee must not be charged twice in one list unless a second visit is stated."],
  ["C2-PLB-11", "high", rDupLabour, "Proposed rule: the same tech must not be billed twice for the same hours in one list."],
  ["C2-PLB-12", "medium", rTwoTrips, "Proposed rule: two trip charges in the same list need a second visit described in the quote."],
  ["C2-PLB-13", "medium", rFeeNoWork, "Proposed rule: a snake, jetter, camera or jackhammer fee needs matching work in the written scope."],
  ["C2-PLB-14", "medium", rFvKit, "Proposed rule: a new flush valve or flushometer should not also carry a rebuild kit or diaphragm for the same fixture."],
  ["C2-PLB-15", "medium", rHelperSmall, "Proposed rule: a second tech or helper on a one-fixture job that only changes small parts needs a stated reason."],
];
export const RULES = CHECKS.map(([id, severity, , statement]) => ({ id, severity, statement }));

// Every finding on one Plumbing quote: { rule, severity, message, line }, where line is the quote
// line exactly as written, amounts included. For tests and the parity check; what is stored and
// shown goes through tradeCheckOf, which removes the amounts. jobType is worked out from the
// quote unless given.
export function plumbingFindings(quote, { jobType } = {}) {
  const text = typeof quote === "string" ? quote : "";
  const P = parse(text);
  const src = new Map(P.map((r) => [r.text, r.src]));
  const jt = jobType ?? jobTypeOf(text);
  const out = [];
  for (const [rule, severity, check] of CHECKS) {
    const hit = check(P, jt);
    if (hit) out.push({ rule, severity, message: hit[0], line: src.get(hit[1]) ?? hit[1] });
  }
  return out;
}

// ---------------------------------------------------------------- what is stored and shown
// The quote line without its amounts, the same ones the parser reads as amounts: every "$" amount
// on the line, else an amount written before a "$", else a bare 2-decimal amount at the end. No
// em dash either.
const REMOVED = () => "$[removed]";
export function cleanLine(line) {
  let s = String(line ?? "");
  if (lastMatch(MONEY, s)) s = s.replace(MONEY, REMOVED);
  else if (lastMatch(POSTFIX, s)) s = s.replace(POSTFIX, REMOVED);
  else {
    const b = BARE.exec(s);
    if (b && LETTER.test(s.slice(0, b.index))) s = s.slice(0, b.index) + REMOVED();
  }
  return stripMoney(s).replace(/\s*\u2014\s*/g, ", ").replace(/\s+/g, " ").trim().slice(0, 240);
}

// TRADE_CHECK=on in Vercel turns the pilot on. Off by default.
export const tradeCheckOn = (env = process.env) => String(env.TRADE_CHECK || "").trim().toLowerCase() === "on";
export const isPlumbing = (trade) => String(trade || "").trim().toLowerCase() === "plumbing";

// What is kept for one task read from ClickUp (t from taskFields): null when the pilot is off or the
// work order is not Plumbing (a work order with no Trade is not checked), else its findings with
// the amounts removed. An empty list means checked, nothing found.
export function tradeCheckOf(t, env = process.env) {
  if (!tradeCheckOn(env) || !isPlumbing(t?.trade)) return null;
  return plumbingFindings(String(t.quote || "")).map((f) => ({ rule: f.rule, severity: f.severity, message: f.message, evidence: cleanLine(f.line) }));
}

// Stored findings (JSON text) for the queue, each with its rule's "Proposed rule" statement. Null
// while the pilot is off, so turning TRADE_CHECK off hides what earlier runs stored.
export function tradeCheckForShow(stored, env = process.env) {
  if (!tradeCheckOn(env) || stored == null) return null;
  let list;
  try { list = typeof stored === "string" ? JSON.parse(stored) : stored; } catch { return null; }
  if (!Array.isArray(list)) return null;
  return list.map((f) => ({ ...f, label: RULES.find((r) => r.id === f.rule)?.statement || null }));
}
