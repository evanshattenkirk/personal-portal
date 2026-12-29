// Roof Leads: types and the pure rules for packs, calls and sales. The page
// and the server actions both use these, so they agree on what can be sold.

export type PackStatus = "draft" | "hold" | "ready";
export const PACK_STATUS: PackStatus[] = ["draft", "hold", "ready"];

export const CALL_STATUS = [
  "not_called",
  "voicemail",
  "not_now",
  "sample_sent",
  "negotiating",
  "sold",
  "no",
] as const;
export type CallStatus = (typeof CALL_STATUS)[number];
export const CALL_LABEL: Record<CallStatus, string> = {
  not_called: "Not called",
  voicemail: "Left voicemail",
  not_now: "Talked, not now",
  sample_sent: "Sample sent",
  negotiating: "Negotiating",
  sold: "Sold",
  no: "No",
};

export const SALE_STATUS = ["agreed", "paid", "delivered", "refunded"] as const;
export type SaleStatus = (typeof SALE_STATUS)[number];

export interface RoofPack {
  id: string;
  state: string;
  county: string;
  area: string | null;
  zip: string | null;
  roofsGraded: number | null;
  leadCount: number;
  confirmedCount: number;
  likelyCount: number;
  price: number | null;
  exclusiveDays: number;
  status: PackStatus;
  /** What the research says about the pack. Always refreshed by an import. */
  statusNote: string | null;
  notes: string | null;
  edited: string[];
  importedAt: string | null;
}

export interface RoofLead {
  id: string;
  packId: string;
  position: number;
  tier: string | null;
  address: string;
  city: string | null;
  zip: string | null;
  owner: string | null;
  mailingAddress: string | null;
  yearBuilt: number | null;
  roof: string | null;
  wear: string | null;
  lastPermit: string | null;
  shows: string | null;
  graderNotes: string | null;
  ownerRecord: string | null;
  sqft: number | null;
  justValue: number | null;
  checkFirst: string | null;
  mapUrl: string | null;
  parcelId: string | null;
}

export interface Roofer {
  id: string;
  state: string;
  county: string;
  company: string;
  contactName: string | null;
  office: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  license: string | null;
  licenseStatus: string | null;
  since: string | null;
  rating: string | null;
  priority: number;
  whyCall: string | null;
  buyingSignals: string | null;
  redFlags: string | null;
  research: string | null;
  status: CallStatus;
  lastContact: string | null;
  nextOn: string | null;
  nextStep: string | null;
  notes: string | null;
  edited: string[];
  importedAt: string | null;
}

export interface RoofSale {
  id: string;
  packId: string;
  rooferId: string | null;
  buyer: string;
  price: number;
  status: SaleStatus;
  agreedOn: string;
  paidOn: string | null;
  deliveredOn: string | null;
  exclusiveUntil: string | null;
  note: string | null;
}

export interface RoofData {
  demo: boolean;
  ready: boolean;
  packs: RoofPack[];
  roofers: Roofer[];
  sales: RoofSale[];
}

export const emptyRoofs = (ready = true): RoofData => ({
  demo: false,
  ready,
  packs: [],
  roofers: [],
  sales: [],
});

// ---------- Dates (plain YYYY-MM-DD, no time zone math) ----------

export function addDays(iso: string, days: number) {
  const d = new Date(iso.slice(0, 10) + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Moves a Saturday or Sunday to Monday: nobody answers an office line then. */
export function nextWeekday(iso: string) {
  const day = new Date(iso + "T00:00:00Z").getUTCDay();
  return day === 6 ? addDays(iso, 2) : day === 0 ? addDays(iso, 1) : iso;
}

// ---------- Counties and packs ----------

export const countyKey = (x: { state: string; county: string }) =>
  `${x.state}|${x.county}`.toLowerCase();
export const countyName = (x: { state: string; county: string }) => `${x.county}, ${x.state}`;
export const packName = (p: RoofPack) =>
  [p.area, p.zip].filter(Boolean).join(" ") || countyName(p);

/** The sale that keeps a pack off the market today, if any. */
export function holdingSale(packId: string, sales: RoofSale[], today: string) {
  return (
    sales.find(
      (s) =>
        s.packId === packId &&
        (s.status === "agreed" ||
          ((s.status === "paid" || s.status === "delivered") &&
            (!s.exclusiveUntil || s.exclusiveUntil >= today))),
    ) ?? null
  );
}

export type PackState = "draft" | "hold" | "available" | "reserved" | "sold";

export function packState(pack: RoofPack, sales: RoofSale[], today: string) {
  const sale = holdingSale(pack.id, sales, today);
  const state: PackState = sale
    ? sale.status === "agreed"
      ? "reserved"
      : "sold"
    : pack.status === "ready"
      ? "available"
      : pack.status;
  return { state, sale };
}

/** Why this pack can't be sold today, or null when it can. */
export function sellBlock(pack: RoofPack, sales: RoofSale[], today: string): string | null {
  const { state, sale } = packState(pack, sales, today);
  if (state === "reserved") return `${sale!.buyer} already agreed to buy it.`;
  if (state === "sold")
    return sale!.exclusiveUntil
      ? `Exclusive to ${sale!.buyer} until ${sale!.exclusiveUntil}.`
      : `Sold to ${sale!.buyer}.`;
  if (state === "hold") return "This pack is on hold.";
  if (state === "draft") return "This pack isn't marked ready yet.";
  if (!pack.leadCount) return "This pack has no leads yet.";
  return null;
}

/**
 * Whether an import may replace a pack's leads. Once someone has agreed to
 * buy, the list stays exactly what they were sold.
 */
export const leadsLocked = (packId: string, sales: RoofSale[]) =>
  sales.some((s) => s.packId === packId && s.status !== "refunded");

// ---------- Sales ----------

export type SaleStep = "paid" | "delivered" | "refunded";

/** The allowed moves: agreed, then paid, then delivered. A refund needs a payment. */
export function advanceSale(
  sale: RoofSale,
  step: SaleStep,
  pack: RoofPack,
  today: string,
): RoofSale {
  if (step === "paid") {
    if (sale.status !== "agreed") throw new Error("Only an agreed sale can be marked paid.");
    return {
      ...sale,
      status: "paid",
      paidOn: today,
      exclusiveUntil: addDays(today, pack.exclusiveDays),
    };
  }
  if (step === "delivered") {
    if (sale.status !== "paid") throw new Error("Get paid before you deliver the pack.");
    return { ...sale, status: "delivered", deliveredOn: today };
  }
  if (sale.status !== "paid" && sale.status !== "delivered")
    throw new Error("Only a paid sale can be refunded.");
  return { ...sale, status: "refunded", exclusiveUntil: null };
}

export const canDownload = (sale: RoofSale) =>
  sale.status === "paid" || sale.status === "delivered";

export function moneySummary(data: RoofData, today: string) {
  const sum = (list: RoofSale[]) => list.reduce((n, s) => n + s.price, 0);
  const available = data.packs.filter((p) => !sellBlock(p, data.sales, today));
  const collected = data.sales.filter(canDownload);
  return {
    availableCount: available.length,
    availableValue: available.reduce((n, p) => n + (p.price ?? 0), 0),
    leadsReady: available.reduce((n, p) => n + p.leadCount, 0),
    waiting: sum(data.sales.filter((s) => s.status === "agreed")),
    toDeliver: data.sales.filter((s) => s.status === "paid").length,
    collected: sum(collected),
    collectedThisMonth: sum(
      collected.filter((s) => s.paidOn?.slice(0, 7) === today.slice(0, 7)),
    ),
  };
}

// ---------- Calls ----------

/** Default follow-up, in days, after each call outcome. Null means none. */
const FOLLOW_UP: Record<CallStatus, number | null> = {
  not_called: null,
  voicemail: 2,
  not_now: 30,
  sample_sent: 1,
  negotiating: 2,
  sold: null,
  no: null,
};

/** What logging a call changes: the outcome, when it happened, when to call next. */
export function callOutcome(status: CallStatus, now: Date, today: string) {
  const days = FOLLOW_UP[status];
  return {
    status,
    lastContact: now.toISOString(),
    nextOn: days == null ? null : nextWeekday(addDays(today, days)),
  };
}

export const closed = (r: Roofer) => r.status === "sold" || r.status === "no";

/** Follow-ups that are due today or overdue, oldest first. */
export const dueFollowUps = (roofers: Roofer[], today: string) =>
  roofers
    .filter((r) => !closed(r) && r.nextOn && r.nextOn <= today)
    .sort((a, b) => a.nextOn!.localeCompare(b.nextOn!) || a.priority - b.priority);

/** First calls worth making now: never called, has a phone, and has a pack to sell them. */
export function firstCalls(data: RoofData, today: string) {
  const sellable = new Set(
    data.packs.filter((p) => !sellBlock(p, data.sales, today)).map(countyKey),
  );
  return data.roofers
    .filter((r) => r.status === "not_called" && r.phone && !r.nextOn && sellable.has(countyKey(r)))
    .sort(
      (a, b) =>
        a.priority - b.priority ||
        Number(Boolean(a.redFlags)) - Number(Boolean(b.redFlags)) ||
        a.company.localeCompare(b.company),
    );
}

export function telHref(phone: string) {
  const main = phone.split(/\s*(?:ext\.?|x|,|;|\/)\s*/i)[0];
  const digits = main.replace(/\D/g, "");
  if (digits.length === 10) return `tel:+1${digits}`;
  if (digits.length === 11 && digits.startsWith("1")) return `tel:+${digits}`;
  return null;
}

// ---------- The file a buyer gets ----------

const DELIVERY: [string, (l: RoofLead, i: number) => unknown][] = [
  ["#", (_, i) => i + 1],
  ["Tier", (l) => l.tier],
  ["Property address", (l) => l.address],
  ["City", (l) => l.city],
  ["ZIP", (l) => l.zip],
  ["Owner", (l) => l.owner],
  ["Owner mailing address", (l) => l.mailingAddress],
  ["Year built", (l) => l.yearBuilt],
  ["Last roof permit", (l) => l.lastPermit],
  ["Roof", (l) => l.roof],
  ["Wear grade", (l) => l.wear],
  ["What the aerials show", (l) => l.shows],
  ["Heated sq ft", (l) => l.sqft],
  ["County just value ($)", (l) => l.justValue],
  ["Check before visiting", (l) => l.checkFirst],
  ["Map", (l) => l.mapUrl],
  ["Parcel ID", (l) => l.parcelId],
];

function csvCell(v: unknown) {
  if (v == null) return "";
  let s = String(v);
  // Text that starts like a formula would run when the buyer opens the file.
  if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

/** The buyer's CSV. Columns with nothing in them are left out. */
export function deliveryCsv(leads: RoofLead[]) {
  const cols = DELIVERY.filter(([, get]) => leads.some((l, i) => get(l, i) != null));
  return [
    cols.map(([name]) => csvCell(name)).join(","),
    ...leads.map((l, i) => cols.map(([, get]) => csvCell(get(l, i))).join(",")),
  ].join("\r\n");
}
