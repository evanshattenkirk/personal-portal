import test from "node:test";
import assert from "node:assert/strict";
import {
  advanceSale,
  callOutcome,
  canDownload,
  deliveryCsv,
  dueFollowUps,
  firstCalls,
  leadsLocked,
  moneySummary,
  nextWeekday,
  packState,
  sellBlock,
  telHref,
  type RoofPack,
  type RoofSale,
  type Roofer,
} from "../src/lib/roofs.ts";
import {
  applyEdit,
  fromRoofRow,
  mergeImport,
  parseRoofImport,
  toRoofRow,
  validateRoofRecord,
} from "../src/lib/roofs-records.ts";
import { roofsDemo } from "../src/lib/roofs-demo.ts";

const today = "2026-12-22"; // a Tuesday
const now = new Date("2026-12-22T15:00:00Z");
const pack = (p: Partial<RoofPack> = {}): RoofPack => ({
  ...(mergeImport("packs", null, { id: "fl-x-1", state: "FL", county: "X", zip: "1", price: 200, status: "ready" }, now)),
  leadCount: 10,
  ...p,
});
const sale = (s: Partial<RoofSale> = {}): RoofSale => ({
  id: "s1", packId: "fl-x-1", rooferId: null, buyer: "Acme", price: 200, status: "agreed",
  agreedOn: today, paidOn: null, deliveredOn: null, exclusiveUntil: null, note: null, ...s,
});
const roofer = (r: Record<string, unknown> = {}): Roofer => ({
  ...mergeImport("roofers", null, { id: "r1", state: "FL", county: "X", company: "Acme", phone: "(555) 555-0101" }, now),
  ...r,
});

test("a pack sells once at a time and frees up when exclusivity ends or money goes back", () => {
  assert.equal(sellBlock(pack(), [], today), null);
  assert.match(sellBlock(pack(), [sale()], today)!, /already agreed/);
  const paid = sale({ status: "paid", exclusiveUntil: "2026-12-22" });
  assert.match(sellBlock(pack(), [paid], today)!, /Exclusive to Acme/);
  assert.equal(sellBlock(pack(), [paid], "2026-12-23"), null);
  assert.equal(sellBlock(pack(), [sale({ status: "refunded" })], today), null);
  assert.equal(sellBlock(pack(), [sale({ packId: "other" })], today), null);
});

test("packs on hold, in draft or empty can't be sold", () => {
  assert.match(sellBlock(pack({ status: "hold" }), [], today)!, /on hold/);
  assert.match(sellBlock(pack({ status: "draft" }), [], today)!, /ready/);
  assert.match(sellBlock(pack({ leadCount: 0 }), [], today)!, /no leads/);
  assert.equal(packState(pack({ status: "hold" }), [sale({ status: "delivered", exclusiveUntil: "2027-01-01" })], today).state, "sold");
});

test("a sale goes agreed, paid, delivered, and the file unlocks only when paid", () => {
  const agreed = sale();
  assert.equal(canDownload(agreed), false);
  assert.throws(() => advanceSale(agreed, "delivered", pack(), today), /paid/);
  assert.throws(() => advanceSale(agreed, "refunded", pack(), today), /paid/);
  const paid = advanceSale(agreed, "paid", pack(), today);
  assert.deepEqual([paid.paidOn, paid.exclusiveUntil, canDownload(paid)], [today, "2027-02-20", true]);
  const sent = advanceSale(paid, "delivered", pack(), "2026-12-23");
  assert.equal(sent.deliveredOn, "2026-12-23");
  assert.throws(() => advanceSale(sent, "paid", pack(), today));
  assert.equal(canDownload(advanceSale(sent, "refunded", pack(), today)), false);
});

test("leads stay as sold until a refund", () => {
  assert.equal(leadsLocked("fl-x-1", [sale({ status: "delivered", exclusiveUntil: "2020-01-01" })]), true);
  assert.equal(leadsLocked("fl-x-1", [sale({ status: "refunded" })]), false);
});

test("logging a call sets the follow-up on a weekday", () => {
  assert.equal(nextWeekday("2026-12-26"), "2026-12-28");
  assert.equal(nextWeekday("2026-12-27"), "2026-12-28");
  assert.equal(callOutcome("sample_sent", now, today).nextOn, "2026-12-23");
  assert.equal(callOutcome("voicemail", now, "2026-12-24").nextOn, "2026-12-28");
  assert.equal(callOutcome("no", now, today).nextOn, null);
});

test("the call queue shows due follow-ups, and first calls only where a pack can be sold", () => {
  const list = [
    roofer({ id: "a", nextOn: "2026-12-23" }),
    roofer({ id: "b", nextOn: today }),
    roofer({ id: "c", nextOn: "2026-12-01", status: "no" }),
    roofer({ id: "d", nextOn: "2026-12-20", status: "voicemail" }),
  ];
  assert.deepEqual(dueFollowUps(list, today).map((r) => r.id), ["d", "b"]);
  const data = {
    demo: false, ready: true, sales: [],
    packs: [pack(), pack({ id: "fl-y-1", county: "Y", status: "hold" })],
    roofers: [
      roofer({ id: "low", priority: 3 }), roofer({ id: "top", priority: 1 }),
      roofer({ id: "nophone", phone: null }), roofer({ id: "held", county: "Y" }),
      roofer({ id: "case", county: "x", priority: 2 }),
    ],
  };
  assert.deepEqual(firstCalls(data, today).map((r) => r.id), ["top", "case", "low"]);
  assert.deepEqual(firstCalls({ ...data, sales: [sale()] }, today), []);
});

test("money counts paid sales and leaves out refunds", () => {
  const m = moneySummary({
    demo: false, ready: true, packs: [pack()], roofers: [],
    sales: [
      sale({ id: "1", packId: "a", status: "delivered", paidOn: "2026-11-30", price: 100 }),
      sale({ id: "2", packId: "b", status: "paid", paidOn: "2026-12-01", price: 50 }),
      sale({ id: "3", packId: "c", status: "refunded", paidOn: "2026-12-01", price: 999 }),
      sale({ id: "4", packId: "d", price: 70 }),
    ],
  }, today);
  assert.deepEqual(
    [m.collected, m.collectedThisMonth, m.waiting, m.toDeliver, m.availableValue],
    [150, 50, 70, 1, 200],
  );
});

test("an import refreshes research but never what was changed by hand", () => {
  let saved = roofer({ phone: "(555) 555-0101" });
  saved = applyEdit("roofers", saved, { phone: "(555) 555-0199", status: "voicemail", notes: "Ask for Sam", id: "hacked", state: "TX" });
  assert.deepEqual([saved.id, saved.state], ["r1", "FL"]);
  const next = mergeImport("roofers", saved, {
    id: "r1", state: "FL", county: "X", company: "Acme", phone: "(555) 555-0000", rating: "4.9", status: "no", notes: "from file",
  }, now);
  assert.deepEqual(
    [next.phone, next.rating, next.status, next.notes],
    ["(555) 555-0199", "4.9", "voicemail", "Ask for Sam"],
  );
  const p = applyEdit("packs", pack(), { price: 250, exclusiveDays: 60 });
  assert.deepEqual(p.edited, ["price"]);
  const merged = mergeImport("packs", p, { id: "fl-x-1", price: 100, status: "hold", statusNote: "Re-check", leadCount: 999 }, now);
  assert.deepEqual([merged.price, merged.status, merged.statusNote, merged.leadCount], [250, "hold", "Re-check", 10]);
});

test("edits keep required values and drop bad ones", () => {
  assert.equal(applyEdit("packs", pack(), { exclusiveDays: null }).exclusiveDays, 60);
  assert.equal(applyEdit("packs", pack(), { price: null }).price, null);
  assert.throws(() => applyEdit("roofers", roofer(), { company: "" }), /company is required/);
  assert.throws(() => applyEdit("roofers", roofer(), { status: "maybe" }), /must be one of/);
  assert.throws(() => validateRoofRecord("leads", { id: "a", packId: "b", address: "1 St", mapUrl: "javascript:alert(1)" }));
});

test("a bad import file is refused before anything is saved", () => {
  const file = (over = {}) => JSON.stringify({
    version: 1, generatedAt: null,
    packs: [{ id: "fl-x-1", state: "FL", county: "X", leads: [{ id: "l1", address: "1 Sample St", tier: "Likely" }] }],
    roofers: [{ id: "r1", state: "FL", county: "X", company: "Acme" }],
    ...over,
  });
  const ok = parseRoofImport(file());
  assert.equal(ok.packs[0].leads![0].packId, "fl-x-1");
  const only = (leads: unknown) => file({ packs: [{ id: "p", state: "FL", county: "X", leads }] });
  assert.equal(parseRoofImport(only(undefined)).packs[0].leads, null);
  assert.throws(() => parseRoofImport(only(null)), /p: leads must be a list/);
  assert.throws(() => parseRoofImport(only({})), /p: leads must be a list/);
  assert.throws(() => parseRoofImport("nope"), /isn't a portal import/);
  assert.throws(() => parseRoofImport(file({ version: 2 })), /isn't a portal import/);
  assert.throws(() => parseRoofImport(file({ packs: [{ id: "p", state: "FL", county: "X", leads: [{ id: "l" }] }] })), /p, lead 1: address/);
  assert.throws(
    () => parseRoofImport(file({ roofers: [{ id: "r", state: "FL", county: "X", company: "A" }, { id: "r", state: "FL", county: "X", company: "B" }] })),
    /twice/,
  );
});

test("rows survive the trip to the database and back", () => {
  const r = roofer({ edited: ["phone"], nextOn: today });
  assert.deepEqual(fromRoofRow("roofers", toRoofRow("roofers", r)), r);
  assert.equal(fromRoofRow("packs", { ...toRoofRow("packs", pack()), price: "199.50" }).price, 199.5);
});

test("the buyer's file quotes text, blocks formulas and skips empty columns", () => {
  const [lead] = roofsDemo(today).leads;
  const csv = deliveryCsv([{ ...lead, owner: '=HYPERLINK("x")', shows: "streaks, patches" }]);
  const [head, row] = csv.split("\r\n");
  assert.ok(!head.includes("Map"));
  assert.ok(row.includes(`"'=HYPERLINK(""x"")"`));
  assert.ok(row.includes('"streaks, patches"'));
});

test("phone links handle extensions and refuse partial numbers", () => {
  assert.equal(telHref("(407) 555-0101 ext. 4"), "tel:+14075550101");
  assert.equal(telHref("1-407-555-0101"), "tel:+14075550101");
  assert.equal(telHref("Look up"), null);
});

test("the demo is fictional and valid", () => {
  const { data, leads } = roofsDemo(today);
  assert.ok(data.roofers.every((r) => !r.phone || r.phone.includes("555-01")));
  for (const l of leads) validateRoofRecord("leads", l);
});
