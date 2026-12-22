// Roof Leads records: allowed fields, validation, row mapping, and how an
// import merges with what's been changed by hand.
import { coerce, type FieldKind } from "./clipfarm-records.ts";
import {
  CALL_STATUS,
  PACK_STATUS,
  SALE_STATUS,
  type RoofLead,
  type RoofPack,
  type RoofSale,
  type Roofer,
} from "./roofs.ts";

export interface RoofEntityMap {
  packs: RoofPack;
  leads: RoofLead;
  roofers: Roofer;
  sales: RoofSale;
}
export type RoofEntity = keyof RoofEntityMap;

export const roofTables: Record<RoofEntity, string> = {
  packs: "roof_packs",
  leads: "roof_leads",
  roofers: "roofers",
  sales: "roof_sales",
};

const schema: Record<RoofEntity, Record<string, FieldKind>> = {
  packs: {
    id: "text",
    state: "text",
    county: "text",
    area: "text",
    zip: "text",
    roofsGraded: "int",
    leadCount: "int",
    confirmedCount: "int",
    likelyCount: "int",
    price: "num",
    exclusiveDays: "int",
    status: { oneOf: PACK_STATUS },
    statusNote: "longtext",
    notes: "longtext",
    importedAt: "ts",
  },
  leads: {
    id: "text",
    packId: "text",
    position: "int",
    tier: "text",
    address: "text",
    city: "text",
    zip: "text",
    owner: "text",
    mailingAddress: "text",
    yearBuilt: "int",
    roof: "text",
    wear: "text",
    lastPermit: "text",
    shows: "longtext",
    graderNotes: "longtext",
    ownerRecord: "text",
    sqft: "int",
    justValue: "num",
    checkFirst: "longtext",
    mapUrl: "url",
    parcelId: "text",
  },
  roofers: {
    id: "text",
    state: "text",
    county: "text",
    company: "text",
    contactName: "text",
    office: "text",
    phone: "text",
    email: "text",
    website: "url",
    license: "text",
    licenseStatus: "text",
    since: "text",
    rating: "text",
    priority: "int",
    whyCall: "longtext",
    buyingSignals: "longtext",
    redFlags: "longtext",
    research: "longtext",
    status: { oneOf: CALL_STATUS },
    lastContact: "ts",
    nextOn: "date",
    nextStep: "text",
    notes: "longtext",
    importedAt: "ts",
  },
  sales: {
    id: "text",
    packId: "text",
    rooferId: "text",
    buyer: "text",
    price: "num",
    status: { oneOf: SALE_STATUS },
    agreedOn: "date",
    paidOn: "date",
    deliveredOn: "date",
    exclusiveUntil: "date",
    note: "longtext",
  },
};

const required: Record<RoofEntity, string[]> = {
  packs: ["id", "state", "county"],
  leads: ["id", "packId", "address"],
  roofers: ["id", "state", "county", "company"],
  sales: ["id", "packId", "buyer", "price", "agreedOn"],
};

const defaults: Record<RoofEntity, Record<string, unknown>> = {
  packs: { leadCount: 0, confirmedCount: 0, likelyCount: 0, exclusiveDays: 60, status: "draft" },
  leads: { position: 0 },
  roofers: { priority: 2, status: "not_called" },
  sales: { status: "agreed" },
};

/** Keeps only known fields, cleans them, and checks required ones. `partial` skips defaults. */
export function validateRoofRecord<K extends RoofEntity>(
  entity: K,
  input: unknown,
  { partial = false } = {},
): Partial<RoofEntityMap[K]> {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw new Error("Send a record object.");
  const raw = input as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [key, kind] of Object.entries(schema[entity])) {
    const value = key in raw ? coerce(key, kind, raw[key]) : undefined;
    if (value != null) out[key] = value;
    else if (key in defaults[entity]) {
      // A field that must have a value is never cleared by a partial change.
      if (!partial) out[key] = defaults[entity][key];
    } else if (value === null || !partial) out[key] = null;
  }
  for (const key of required[entity])
    if (partial ? key in out && out[key] == null : out[key] == null)
      throw new Error(`${key} is required.`);
  if (out.id != null && !/^[A-Za-z0-9_-]{1,120}$/.test(String(out.id)))
    throw new Error("id may use letters, numbers, - and _ only.");
  return out as Partial<RoofEntityMap[K]>;
}

const snake = (s: string) => s.replace(/[A-Z]/g, (m) => "_" + m.toLowerCase());
const hasEdited = (entity: RoofEntity) => entity === "packs" || entity === "roofers";

export function toRoofRow(entity: RoofEntity, record: object) {
  const from = record as Record<string, unknown>;
  const row: Record<string, unknown> = {};
  for (const key of Object.keys(schema[entity])) if (key in from) row[snake(key)] = from[key];
  if (hasEdited(entity) && "edited" in from) row.edited = from.edited;
  return row;
}

export function fromRoofRow<K extends RoofEntity>(
  entity: K,
  row: Record<string, unknown>,
): RoofEntityMap[K] {
  const out: Record<string, unknown> = {};
  for (const [key, kind] of Object.entries(schema[entity])) {
    const v = row[snake(key)] ?? null;
    out[key] = (kind === "num" || kind === "int") && v != null ? Number(v) : v;
  }
  if (hasEdited(entity)) out.edited = Array.isArray(row.edited) ? row.edited : [];
  return out as unknown as RoofEntityMap[K];
}

// ---------- Changes made on the page ----------

const HAND_EDITABLE = {
  packs: ["area", "price", "exclusiveDays", "status", "notes"],
  roofers: [
    "company", "contactName", "office", "phone", "email", "website", "license", "priority",
    "status", "lastContact", "nextOn", "nextStep", "notes",
  ],
} as const;

/** Applies a change made on the page and remembers which fields it touched. */
export function applyEdit<K extends "packs" | "roofers">(
  entity: K,
  existing: RoofEntityMap[K],
  patch: Record<string, unknown>,
): RoofEntityMap[K] {
  const allowed = HAND_EDITABLE[entity] as readonly string[];
  const clean = validateRoofRecord(
    entity,
    Object.fromEntries(Object.entries(patch).filter(([k]) => allowed.includes(k))),
    { partial: true },
  ) as Record<string, unknown>;
  const before = existing as unknown as Record<string, unknown>;
  const changed = Object.keys(clean).filter((k) => clean[k] !== before[k]);
  return {
    ...existing,
    ...clean,
    edited: [...new Set([...existing.edited, ...changed])],
  };
}

// ---------- Imports ----------

const IMPORT_FIELDS = {
  packs: ["state", "county", "area", "zip", "roofsGraded", "price", "exclusiveDays", "status", "statusNote"],
  roofers: [
    "state", "county", "company", "contactName", "office", "phone", "email", "website", "license",
    "licenseStatus", "since", "rating", "priority", "whyCall", "buyingSignals", "redFlags", "research",
  ],
} as const;

/**
 * Merges a researched record into what's saved. New facts replace old ones,
 * except in fields changed by hand. Call status, notes and lead counts are
 * never taken from the file.
 */
export function mergeImport<K extends "packs" | "roofers">(
  entity: K,
  existing: RoofEntityMap[K] | null,
  input: unknown,
  now: Date,
): RoofEntityMap[K] {
  const raw = (input ?? {}) as Record<string, unknown>;
  const picked: Record<string, unknown> = { id: raw.id };
  for (const k of IMPORT_FIELDS[entity])
    if (k in raw && !(existing?.edited ?? []).includes(k)) picked[k] = raw[k];
  const importedAt = now.toISOString();
  if (!existing)
    return {
      ...validateRoofRecord(entity, picked),
      edited: [],
      importedAt,
    } as unknown as RoofEntityMap[K];
  return {
    ...existing,
    ...validateRoofRecord(entity, picked, { partial: true }),
    importedAt,
  };
}

export interface RoofImport {
  version: 1;
  generatedAt: string | null;
  /** `leads` is null when the file has none for that pack: saved leads are left alone. */
  packs: { pack: Record<string, unknown>; leads: Record<string, unknown>[] | null }[];
  roofers: Record<string, unknown>[];
}

/**
 * Reads an import file and checks every record before anything is saved, so
 * one bad row can't leave a half-finished import.
 */
export function parseRoofImport(text: string): RoofImport {
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error("That isn't a portal import file.");
  }
  if (raw?.version !== 1 || !Array.isArray(raw.packs) || !Array.isArray(raw.roofers))
    throw new Error("That isn't a portal import file.");
  const now = new Date();
  const seen = new Set<string>();
  const once = (id: string) => {
    if (seen.has(id)) throw new Error(`The file has ${id} twice.`);
    seen.add(id);
  };
  const packs = raw.packs.map((p: Record<string, unknown>) => {
    const { leads, ...pack } = p ?? {};
    const { id } = mergeImport("packs", null, pack, now);
    once(id);
    if (leads === undefined) return { pack, leads: null };
    // Anything else that isn't a list is a broken file, not an empty pack.
    if (!Array.isArray(leads)) throw new Error(`${id}: leads must be a list.`);
    const clean = leads.map((l, i) => {
      try {
        const lead = validateRoofRecord("leads", { ...l, packId: id, position: i });
        once(lead.id!);
        return lead as Record<string, unknown>;
      } catch (e) {
        throw new Error(`${id}, lead ${i + 1}: ${(e as Error).message}`);
      }
    });
    return { pack, leads: clean };
  });
  for (const r of raw.roofers as Record<string, unknown>[]) {
    try {
      once(mergeImport("roofers", null, r, now).id);
    } catch (e) {
      throw new Error(`${String(r?.company ?? "A company")}: ${(e as Error).message}`);
    }
  }
  return {
    version: 1,
    generatedAt: typeof raw.generatedAt === "string" ? raw.generatedAt : null,
    packs,
    roofers: raw.roofers as Record<string, unknown>[],
  };
}

export const tierCounts = (tiers: (string | null | undefined)[]) => ({
  leadCount: tiers.length,
  confirmedCount: tiers.filter((t) => t?.toLowerCase() === "confirmed").length,
  likelyCount: tiers.filter((t) => t?.toLowerCase() === "likely").length,
});
