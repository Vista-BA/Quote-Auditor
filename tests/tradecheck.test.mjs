// Unit tests for the trade check pilot (lib/tradecheck.js): the Plumbing "Check 2" rules, with a
// quote that must fire and a near miss that must not for every rule, ported from the study's
// planted tests (test_c2_plumbing.py). Every quote here is made up for the test: no client text.
// Also the gates (TRADE_CHECK, the Trade field), the amounts removed from what is kept, and the
// wiring through the daily run's tracker and the queue.
// No network, no API credit: node tests/tradecheck.test.mjs
import { RULES, plumbingFindings, jobTypeOf, cleanLine, tradeCheckOf, tradeCheckOn, tradeCheckForShow, isPlumbing } from "../lib/tradecheck.js";
import { tracker, followUp } from "../lib/track.js";
import { syncQuotes, ensureTables } from "../lib/sync.js";
import { taskFields } from "../lib/clickup.js";
import { stripMoney } from "../lib/money.js";

let pass = 0, fail = 0;
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? pass++ : fail++;
  if (!ok) console.log(`FAIL ${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
};
const AMOUNT = /\$\s*\d|\d\s*\$(?!\[removed\])/;

// ---------- planted quotes, one per rule that must fire and near misses that must not ----------
const TOILET = "Toilet / urinal", DRAIN = "Drain / sewer stoppage", HEATER = "Water heater", BACKFLOW = "Backflow preventer";
const LEAK = "Leak / pipe / valve / water supply", FOUNTAIN = "Drinking fountain / bottle filler";

const NEW_TOILET = (extra) => `Tech Reported that the toilet bowl has a crack
Required is to
Shut off the water supply
Remove and dispose of the damaged toilet
Supply and install new toilet
Apply sealant around the base
Labor:
3 hours labor Tech 1  $225.00
Materials:
Toilet  $300.00
Sealant  $20.00
${extra}`;

const PULLED = (extra) => `Tech Reported that the toilet is clogged
Required is to
Dismount the toilet
Run a snake in the toilet line
Remount the toilet
${extra}Incurred:
Trip  $75.00
3 hours labor Tech 1  $225.00
Snake fee  $200.00
`;

const WH = (remove, extra, lines) => `Tech Reported that the water heater needs to be replaced
Required is to
Shut off the water and power supply
${remove}
Supply and install new water heater
${extra}Labor:
4 hours labor Tech 1  $300.00
Materials:
Water heater  $700.00
${lines}`;

const BF = (extra, lines) => `Tech Reported that the backflow preventer is damaged
Required is to
Shut off the water supply
Remove and dispose of the damaged backflow preventer
Supply and install a new backflow preventer
${extra}Final testing and commissioning
Labor:
3 hours labor Tech 1  $225.00
Materials:
Backflow preventer  $1000.00
${lines}`;

const SLAB = (extra) => `Tech Reported that the pipe under the slab is broken
Required is to
Break the concrete with a jackhammer
Remove and dispose of the damaged pipe
Supply and install a new PVC pipe run
${extra}Labor:
6 hours labor Tech 1  $450.00
Fees:
Jackhammer fee  $260.00
`;

const DIG = (extra) => `Tech Reported that the water line next to the meter is leaking
Required is to
Shut off the water supply
Dig down to expose the buried pipe
Cut and dispose of the damaged pipe section
Supply and install a replacement pipe section
${extra}Labor:
4 hours labor Tech 1  $300.00
Materials:
PVC pipe  $40.00
`;

const TWO_TECHS = (extra, labour, fault = "water leaks from under the toilet base") => `Tech Reported that ${fault}
Required is to
Dismount the toilet
Remove and dispose of the damaged wax ring and flange
Supply and install new wax ring and flange
Remount the toilet
${extra}Incurred:
Trip  $75.00
${labour}Wax ring and flange  $40.00
`;
const T1T2 = "2.5 hours labor Tech 1  $187.50\n2.5 hours labor Tech 2  $187.50\n";

// [rule, must fire, name, quote, job type passed in (optional: worked out from the quote otherwise)]
const TESTS = [
  // C2-PLB-01 new toilet, no wax ring
  ["C2-PLB-01", true, "new toilet set with sealant only", NEW_TOILET("")],
  ["C2-PLB-01", false, "new toilet with a wax ring line", NEW_TOILET("Wax ring  $15.00\n")],
  ["C2-PLB-01", false, 'misspelled "was ring" still counts', NEW_TOILET("New was ring  $15.00\n")],
  ["C2-PLB-01", false, "tank internal assembly kit is not a new toilet",
    "Tech Reported that the parts inside the toilet tank are worn\nRequired is to\nRemove and dispose of the worn toilet tank parts\n"
    + "Supply and install a toilet tank assembly kit\nMaterials:\nToilet assembly kit  $60.00\n"],
  ["C2-PLB-01", false, "P-traps for toilets are not a new toilet",
    "Tech Reported that 6 P-traps need to be installed\nRequired is to\nSupply and install the new Metal P-trap 2 toilets, 2 bathroom sink\n"
    + "Materials:\nQTY 3 - Metal P-trap  $145.00\n"],
  ["C2-PLB-01", false, "existing toilet put back after snaking",
    "Tech reported that the toilet is clogged\nRequired is to:\nDismount the toilet\nRun a snake through the lines\n"
    + "Set the toilet back in place and test it\nTrip $65\nSnaking fee $200\n"],
  ["C2-PLB-01", false, "wall-hung bowl is left out", NEW_TOILET("").replace("new toilet", "new wall-hung toilet")],
  ["C2-PLB-01", false, "toilet already replaced by others",
    "Tech reported that the toilet was replaced by others when we arrived\nIncurred:\nTrip $75\nToilet $294.00\n"],
  // C2-PLB-02 toilet pulled and reset, no wax ring
  ["C2-PLB-02", true, "toilet pulled to snake, no wax ring", PULLED("")],
  ["C2-PLB-02", false, "toilet pulled to snake with a new wax ring", PULLED("Supply and install new wax ring\n")],
  ["C2-PLB-02", false, 'misspelled "was rings" still counts', PULLED("Supply and install two new was rings\n")],
  ["C2-PLB-02", false, "in-tank pressure-assist unit swap",
    "Tech Reported that the ecoflush unit in the tank failed\nRequired is to\nDismount the toilet\nTake out and dispose of the failed ecoflush\n"
    + "Remount the toilet\nSupply and install a new ecoflush unit\nMaterials:\nEcoflush  $250.00\n"],
  ["C2-PLB-02", false, "float adjustment only (no reason to lift the bowl)",
    "Tech reported that both toilets flush weakly\nRequired is to:\nDismount both toilets\nAdjust the water float in each toilet\n"
    + "Remount both toilets\nTrip $75\n2 Labor hours tech 1 $150\n"],
  // C2-PLB-04 water heater replaced, no disposal
  ["C2-PLB-04", true, "heater replaced, old one removed but not disposed", WH("Remove the damaged water heater", "", "")],
  ["C2-PLB-04", false, "heater replaced with a disposal step", WH("Remove and dispose of the damaged water heater", "", "")],
  ["C2-PLB-04", false, "added heater, nothing replaced",
    "Tech reported that the store needs more hot water for the new sink\nRequired is to\nSupply and install a new water heater under the sink\n"
    + "Connect to the water lines\nMaterials:\nWater heater  $400.00\n"],
  // C2-PLB-06 elevated heater, no pan
  ["C2-PLB-06", true, "heater 12 ft up, no pan", WH("Remove and dispose the damaged water heater", "The water heater is located 12 ft high\n", "")],
  ["C2-PLB-06", false, "heater 12 ft up with a drain pan", WH("Remove and dispose the damaged water heater", "The water heater is located 12 ft high\n", "Drain pan  $50.00\n")],
  ["C2-PLB-06", false, "floor-level heater", WH("Remove and dispose the damaged water heater", "", "")],
  // C2-PLB-07 backflow replaced, no test
  ["C2-PLB-07", true, "new backflow, only generic close-out testing", BF("", "")],
  ["C2-PLB-07", false, "new backflow with a test fee", BF("", "Fees:\nBackflow test fee  $150.00\n")],
  ["C2-PLB-07", false, "scope tests and verifies the new backflow", BF("Test the new backflow and verify it works\n", "")],
  ["C2-PLB-07", false, "work done by another vendor", BF("Tech Reported that the job was already done by another vendor\n", "")],
  ["C2-PLB-07", false, "repair kit only",
    "Tech Reported that the backflow is leaking\nRequired is to\nRebuild the backflow with a repair kit\nMaterials:\nBackflow repair kit  $200.00\n"],
  // C2-PLB-08 concrete broken or ground dug, no restore
  ["C2-PLB-08", true, "jackhammer, no patch", SLAB("")],
  ["C2-PLB-08", true, "ground dug, no backfill", DIG("")],
  ["C2-PLB-08", false, "jackhammer with a concrete patch", SLAB("Pour new concrete to patch the floor\n")],
  ["C2-PLB-08", false, "ground dug and backfilled", DIG("Backfill and compact the trench\n")],
  ["C2-PLB-08", false, "excavation only mentioned as a future option",
    "Tech Reported that the mainline is clogged\nRequired is to\nRun a snake\nNote to Customer:\nExcavation of the sewer line may be needed if the camera finds a break\n"
    + "Incurred:\nTrip  $75.00\nSnake fee  $200.00\n"],
  // C2-PLB-10 same fee or part twice in one list
  ["C2-PLB-10", true, "snake charged twice in one list",
    "Tech Reported that the drains are backed up\nRequired is to\nRun a snake through the line\nIncurred:\nTrip  $67.00\nSnake  $250.00\n"
    + "3 hours labor Tech 1  $270.00\nSnake  $250.00\n"],
  ["C2-PLB-10", false, "two faults, one snake each",
    "Tech Reported that the toilet is clogged\nRequired is to\nRun a snake\nTech Reported that the sink is clogged\nRequired is to\nRun a snake\n"
    + "Incurred:\nTrip  $67.00\nSnake  $250.00\n3 hours labor Tech 1  $270.00\nSnake  $250.00\n"],
  ["C2-PLB-10", false, "second snake marked as a second visit",
    "Tech Reported that the drains are backed up\nRequired is to\nRun a snake through the line\nIncurred:\nTrip  $67.00\nSnake  $250.00\n"
    + "Snake (2nd visit)  $250.00\n"],
  // C2-PLB-11 same tech billed twice
  ["C2-PLB-11", true, "Tech 1 billed twice for the same hours", PULLED("").replace("3 hours labor Tech 1  $225.00\n", "3 hours labor Tech 1  $225.00\n3 hours labor Tech 1  $225.00\n")],
  ["C2-PLB-11", false, "Tech 1 and Tech 2", PULLED("").replace("3 hours labor Tech 1  $225.00\n", T1T2)],
  ["C2-PLB-11", false, "Tech 1 on day 1 and day 2",
    "Tech Reported that the line is clogged\nRequired is to\nRun a snake\nDay 1:\n3 hours labor Tech 1  $225.00\nDay 2:\n3 hours labor Tech 1  $225.00\n"],
  // C2-PLB-12 two trips in one list, one visit
  ["C2-PLB-12", true, "trip billed twice in one list",
    "Tech Reported that the toilet is clogged\nRequired is to\nRun a snake down the toilet\nIncurred:\nTrip  $70.00\nTrip incurred  $70.00\n"
    + "4 hours labor Tech  $300.00\n"],
  ["C2-PLB-12", false, "second visit described",
    "Tech Reported that the toilet is clogged\nRequired is to\nRun a snake down the toilet\nReturn on a second visit to jet the line\nIncurred:\n"
    + "Trip  $65.00\nTrip  $65.00\n4 hours labor Tech  $300.00\n"],
  ["C2-PLB-12", false, "second trip sits under the additional repair",
    "Tech reported that the mainline is clogged\nRequired is to:\nRun snake down the main line\nIncurred:\nTrip $65\n3 Labor hours tech $255\n"
    + "Additional Repair:\nTrip $65\n1 Labor hour tech $92\n"],
  // C2-PLB-13 equipment fee with no matching work
  ["C2-PLB-13", true, "jetter fee, scope only snakes",
    "Tech Reported that the mainline is clogged\nRequired is to\nRun a snake through the mainline\nLabor:\n3 hours labor Tech 1  $225.00\n"
    + "Fees:\nHydro jet fee  $400.00\n"],
  ["C2-PLB-13", true, "camera fee, scope snake and jet only",
    "Tech Reported that the mainline is clogged\nRequired is to\nRun a snake\nRun a hydro jet\nFees:\nHydro jet fee  $400.00\nCamera fee  $400.00\n"],
  ["C2-PLB-13", false, "jetter fee with a jetting step",
    "Tech Reported that the mainline is clogged\nRequired is to\nRun a snake through the mainline\nRun a hydro jet through the mainline\n"
    + "Fees:\nHydro jet fee  $400.00\n"],
  ["C2-PLB-13", false, 'misspelled jetting step ("Hydrijet")',
    "Tech Reported that the mainline is clogged\nRequired is to\nSnake the mainline\nHydrijet the main sewer line\nFees:\nHydrojet Fee  $400.00\n"],
  ["C2-PLB-13", false, 'misspelled snaking step ("snack")',
    "Tech reported that the main line is clogged\nRequired is to:\nRun a snack through the main drain line\nEquipment and fees:\nSnake fee $200\n"],
  ["C2-PLB-13", false, "vacuum fee is not checked (water removal is often implicit)",
    WH("Remove and dispose of the damaged water heater", "", "Fees:\nVacuum fee  $150.00\n")],
  ["C2-PLB-13", false, "camera fee on a pipe-bursting job",
    "Tech reported that the line is damaged\nRequired is to:\nPerform pipe bursting to replace the damaged sewer line\nBackfill the trenches\n"
    + "Fees:\nCamera inspection fee $450.00\n"],
  // C2-PLB-14 new flush unit plus rebuild parts
  ["C2-PLB-14", true, "new pressure-assist unit plus a diaphragm",
    "Tech reported that the flushometer is damaged\nRequired is to\nDisconnect and dispose of the failed flushometer\n"
    + "Supply and install a new flushometer plus a diaphragm\nMaterials:\nPressure Assist Flushing System  $350.00\nDiaphragm  $30.00\n"],
  ["C2-PLB-14", false, "rebuild kit only",
    "Tech reported that the flush valve is running\nRequired is to\nSupply and install a flush valve repair kit\nMaterials:\nFlush valve repair kit  $45.00\n"],
  ["C2-PLB-14", false, "two toilets",
    "Tech reported that two flushometers are damaged\nRequired is to\nSupply and install new flushometers\nMaterials:\n"
    + "QTY 2 - Pressure Assist Flushing System  $700.00\nDiaphragm  $30.00\n"],
  // C2-PLB-15 second tech on a one-fixture small-part job
  ["C2-PLB-15", true, "two techs to reset one toilet", TWO_TECHS("", T1T2)],
  ["C2-PLB-15", false, "one tech", TWO_TECHS("", "2.5 hours labor Tech 1  $187.50\n")],
  ["C2-PLB-15", false, "a lone tech labelled Tech 2", TWO_TECHS("", "2.5 hours labor Tech 2  $187.50\n")],
  ["C2-PLB-15", false, "reason stated for the second tech", TWO_TECHS("2 techs are required to lift the commercial toilet safely\n", T1T2)],
  ["C2-PLB-15", false, "two fixtures (urinal and toilet)", TWO_TECHS("Remove and replace the urinal sensor batteries\n", T1T2)],
  ["C2-PLB-15", false, "job type outside the small-fixture types (passed in, as the study did)", TWO_TECHS("", T1T2), DRAIN],
  ["C2-PLB-15", false, "job type outside the small-fixture types (a clogged toilet reads as a drain job)", TWO_TECHS("", T1T2, "the toilet is clogged")],
  ["C2-PLB-15", false, "whole fountain removed",
    "Tech Reported that the water fountain is leaking and needs to be removed\nRequired is to\nShut the water off\n"
    + "Dismount and dispose of the damaged water fountain\nCap off the supply lines\nIncurred:\nTrip  $75.00\n" + T1T2
    + "Supply lines capping  $19.00\n"],
];

for (const [rule, must, name, quote, jobType] of TESTS) {
  const got = plumbingFindings(quote, jobType ? { jobType } : {});
  const f = got.find((x) => x.rule === rule);
  eq(`${rule} ${must ? "must fire" : "must not"}: ${name}`, !!f, must);
  // The evidence is a line of the quote, exactly as written.
  if (f) eq(`${rule} evidence is a quote line: ${name}`, quote.split("\n").map((l) => l.trim()).includes(f.line), true);
}
eq("every kept rule has a must-fire and a must-not test",
  RULES.every((r) => TESTS.some((t) => t[0] === r.id && t[1]) && TESTS.some((t) => t[0] === r.id && !t[1])), true);
eq("the 12 kept rules, in the study's order", RULES.map((r) => r.id),
  ["C2-PLB-01", "C2-PLB-02", "C2-PLB-04", "C2-PLB-06", "C2-PLB-07", "C2-PLB-08", "C2-PLB-10", "C2-PLB-11", "C2-PLB-12", "C2-PLB-13", "C2-PLB-14", "C2-PLB-15"]);
eq("high severity on 08, 10 and 11 only", RULES.filter((r) => r.severity === "high").map((r) => r.id), ["C2-PLB-08", "C2-PLB-10", "C2-PLB-11"]);
eq('statements say "Proposed rule"', RULES.every((r) => r.statement.startsWith("Proposed rule: ")), true);
eq("missing quote text returns nothing", [plumbingFindings(undefined), plumbingFindings(null), plumbingFindings(NaN), plumbingFindings("")], [[], [], [], []]);

// The messages the rules can write, from every planted firing: no amount, no em dash.
{
  const all = TESTS.flatMap(([, , , q, jt]) => plumbingFindings(q, jt ? { jobType: jt } : {}));
  const words = JSON.stringify([all.map((f) => f.message), RULES]);
  eq("messages and statements: no dollar amount, no em dash", [AMOUNT.test(words), words.includes("\u2014")], [false, false]);
  eq("the duplicate messages say how many times, not how much", all.find((f) => f.rule === "C2-PLB-10")?.message,
    "The same equipment or fee (snake) is charged 2 times in one list that covers 1 reported fault(s), with no second visit stated.");
}

// ---------- the job type (rule 15 covers small-fixture jobs only) ----------
eq("job types of planted quotes", [NEW_TOILET(""), PULLED(""), WH("", "", ""), BF("", ""), DIG(""), TWO_TECHS("", "", "the water fountain leaks")].map(jobTypeOf),
  [TOILET, DRAIN, HEATER, BACKFLOW, LEAK, FOUNTAIN]);
eq("a billing-only first line", jobTypeOf("Bill for incurred\nTrip $75"), "No repair quoted (billing only, no access, done by others)");
eq("no fault and no steps", jobTypeOf("Trip $75\nTotal $75"), "Unclassified");
eq("the steps are read when the fault says nothing", jobTypeOf("Required is to\nReplace the faucet cartridge\nCartridge $40"), "Sink / faucet");

// ---------- Python's Unicode reading of text ----------
// A no-break space is a space and a one-half sign is part of a word, as in the study's Python.
{
  // Every planted quote, with each space written as a no-break space: the same rules fire.
  const ids = (q, jt) => plumbingFindings(q, jt ? { jobType: jt } : {}).map((f) => f.rule).join(",");
  const moved = TESTS.filter(([, , , q, jt]) => ids(q, jt) !== ids(q.replace(/ /g, "\u00a0"), jt)).map((t) => t[2]);
  eq("no-break spaces read as spaces", moved, []);
}
eq("the evidence keeps the line as written", plumbingFindings(PULLED("").replace("Dismount the toilet", "Dismount\u00a0the toilet"))[0].line, "Dismount\u00a0the toilet");
eq("Windows line ends", plumbingFindings(PULLED("").replace(/\n/g, "\r\n")).map((f) => f.rule), ["C2-PLB-02"]);

// ---------- what is kept: the quote line with its amounts removed ----------
eq("a $ amount", cleanLine("3 hours labor Tech 1  $225.00"), "3 hours labor Tech 1 $[removed]");
eq("every $ amount on the line, with spaces and commas", cleanLine("Snake fee $ 1,250.50 at $85/hr"), "Snake fee $[removed] at $[removed]/hr");
eq("a negative amount", cleanLine("Credit -$50.00"), "Credit $[removed]");
eq("an amount written before the $", cleanLine("Snake fee 200.00$"), "Snake fee $[removed]");
eq("a bare amount at the end of the line", cleanLine("Concrete bag 80lb   275.15"), "Concrete bag 80lb $[removed]");
eq("a quantity before a $ amount stays", cleanLine("Qty 2 $50"), "Qty 2 $[removed]");
eq("no amount: the line as written", cleanLine("Dismount the toilet"), "Dismount the toilet");
eq("no em dash", cleanLine("Snake fee \u2014 main line $200"), "Snake fee, main line $[removed]");
eq("a long line is cut", cleanLine("x".repeat(500)).length, 240);

// ---------- the gates: TRADE_CHECK=on and a Plumbing work order ----------
const ON = { TRADE_CHECK: "on" };
const dup = "Tech Reported that the drains are backed up\nRequired is to\nRun a snake through the line\nIncurred:\nTrip  $67.00\nSnake  $250.00\n3 hours labor Tech 1  $270.00\nSnake  $250.00\n";
eq("off by default", [tradeCheckOn({}), tradeCheckOn({ TRADE_CHECK: "off" }), tradeCheckOn({ TRADE_CHECK: "yes" }), tradeCheckOn({ TRADE_CHECK: " On " })], [false, false, false, true]);
eq("pilot off: not run", tradeCheckOf({ quote: dup, trade: "Plumbing" }, {}), null);
eq("not a Plumbing work order: not run", tradeCheckOf({ quote: dup, trade: "HVAC" }, ON), null);
eq("no Trade on the work order: not run (the trade is not guessed)", [tradeCheckOf({ quote: dup, trade: "" }, ON), tradeCheckOf({ quote: dup }, ON)], [null, null]);
eq("Plumbing, whatever the case and spacing", [isPlumbing(" plumbing "), isPlumbing("PLUMBING"), isPlumbing("Plumbing PM")], [true, true, false]);
const kept = tradeCheckOf({ quote: dup, trade: "Plumbing" }, ON);
eq("on and Plumbing: the findings, amounts removed", kept, [{ rule: "C2-PLB-10", severity: "high",
  message: "The same equipment or fee (snake) is charged 2 times in one list that covers 1 reported fault(s), with no second visit stated.", evidence: "Snake $[removed]" }]);
eq("checked, nothing found, is an empty list", tradeCheckOf({ quote: "Tech Reported that the faucet drips\nRequired is to\nReplace the cartridge\nCartridge $40", trade: "Plumbing" }, ON), []);
{
  const all = TESTS.flatMap(([, , , q]) => tradeCheckOf({ quote: q, trade: "Plumbing" }, ON));
  eq("nothing kept carries an amount or an em dash", [all.length >= 14, AMOUNT.test(JSON.stringify(all)), JSON.stringify(all).includes("\u2014")], [true, false, false]);
}
// Why the check runs when the quote is read from ClickUp: the stored quote has no amounts, so its
// priced lines are not priced any more and the duplicate is not seen.
eq("the full quote shows the duplicate, the stored one cannot", [plumbingFindings(dup).length, plumbingFindings(stripMoney(dup)).length], [1, 0]);

// ---------- shown in the queue: with the rule's statement, only while the pilot is on ----------
eq("shown with the Proposed rule label", tradeCheckForShow(JSON.stringify(kept), ON)[0].label, RULES.find((r) => r.id === "C2-PLB-10").statement);
eq("nothing shown while the pilot is off", tradeCheckForShow(JSON.stringify(kept), {}), null);
eq("not checked, or unreadable: nothing shown", [tradeCheckForShow(null, ON), tradeCheckForShow("{nope", ON), tradeCheckForShow("[]", ON)], [null, null, []]);

// ---------- the Trade field, and the wiring through the daily run ----------
const drop = (name, value) => ({ name, type: "drop_down", value, type_config: { options: [{ id: "p", name: "Plumbing", orderindex: 3 }, { id: "h", name: "HVAC", orderindex: 4 }] } });
const task = (id, quote, trade) => ({ id, name: `WO ${id}`, url: "", status: { status: "quote ready" }, list: { id: "901" },
  custom_fields: [{ name: "Client Quote", type: "text", value: quote }, ...(trade == null ? [] : [drop("Trade", trade)])] });
eq("the Trade dropdown is read", [taskFields(task("a", dup, "p")).trade, taskFields(task("b", dup, 4)).trade, taskFields(task("c", dup, null)).trade], ["Plumbing", "HVAC", ""]);

function fakeDb() {
  const q = [], rows = new Map();
  return { q, query: async (text, p) => {
    q.push([text.trim().split(/\s+/).slice(0, 3).join(" "), p, text]);
    if (text.startsWith("select")) { const r = rows.get(p[0]); return r ? [r] : []; }
    if (text.startsWith("insert into auto_checks")) rows.set(p[0], { quote_hash: p[7], job: "x", quote: "x", ok: true, answer: "a", field_written_at: "w" });
    return [];
  } };
}
const ANSWER = "This quote doesn't show a reason for a second tech.\nOSHA: No | Safety: No | Two-person step: No";
// The rule ids in one saved value, or null when nothing (or something unreadable) was saved.
const rulesOf = (s) => { try { return JSON.parse(s).map((f) => f.rule); } catch { return null; } };
async function savedTrade(tasks, env) {
  const before = process.env.TRADE_CHECK;
  if (env == null) delete process.env.TRADE_CHECK; else process.env.TRADE_CHECK = env;
  try {
    const db = fakeDb();
    const out = await syncQuotes({ list: async () => ({ tasks, last: true }), sql: db, check: async () => ({ ok: true, answer: ANSWER }), history: null, track: tracker(db) });
    const upd = db.q.find(([s]) => s === "update auto_checks a");
    return { saved: upd?.[1][8], sqlHasColumn: /trade_check = v\.tc/.test(upd?.[2] || ""), out };
  } finally {
    if (before == null) delete process.env.TRADE_CHECK; else process.env.TRADE_CHECK = before;
  }
}
{
  const on = await savedTrade([task("p1", dup, "p"), task("h1", dup, "h"), task("n1", dup, null)], "on");
  eq("daily run, pilot on: Plumbing checked from the full quote, others not", [rulesOf(on.saved?.[0]), on.saved?.[1], on.saved?.[2]], [["C2-PLB-10"], null, null]);
  eq("daily run: what is saved carries no amount", AMOUNT.test(String(on.saved?.[0])), false);
  eq("daily run: saved in the one batched update, as its own column", on.sqlHasColumn, true);
  const off = await savedTrade([task("p2", dup, "p")], null);
  eq("daily run, pilot off: nothing kept (an earlier result is cleared)", off.saved, [null]);
  // A trade check that fails costs only its own field: the other facts are still saved and the run says why.
  const db = fakeDb();
  const tr = tracker(db);
  const t = { ...taskFields(task("x1", dup, "p")) };
  Object.defineProperty(t, "trade", { get() { throw new Error("broken"); } });
  process.env.TRADE_CHECK = "on";
  tr.seen(task("x1", dup, "p"), t);
  delete process.env.TRADE_CHECK;
  const flushed = await tr.flush();
  const upd = db.q.find(([s]) => s === "update auto_checks a");
  eq("a failing trade check keeps the other facts", [upd?.[1][0], upd?.[1][8], flushed.problem], [["x1"], [null], "trade check: broken"]);
}
{
  // Quotes read again after they left the waiting statuses get the trade check too.
  const db = { q: [], query: async (text, p) => { db.q.push([text.trim().split(/\s+/).slice(0, 3).join(" "), p]); return text.trim().startsWith("select") ? [{ task_id: "f1" }] : []; } };
  process.env.TRADE_CHECK = "on";
  await followUp({ sql: db, getTask: async (id) => task(id, dup, "p") });
  delete process.env.TRADE_CHECK;
  const saved = db.q.find(([s]) => s === "update auto_checks a")?.[1][8];
  eq("follow-up reads keep the trade check", rulesOf(saved?.[0]), ["C2-PLB-10"]);
}
{
  const db = { q: [], query: async (text) => { db.q.push(text); return []; } };
  await ensureTables(db);
  eq("the column is added with the others", db.q.some((s) => /add column if not exists trade_check text/.test(s)), true);
}

console.log(`${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
