"use server";
import { createClient } from "@/lib/supabase/server";
import { isPortalOwner, isSupabaseConfigured } from "@/lib/data";
import { todayISO } from "@/lib/model";
import {
  advanceSale,
  callOutcome,
  leadsLocked,
  sellBlock,
  type CallStatus,
  type Roofer,
  type RoofLead,
  type RoofPack,
  type RoofSale,
  type SaleStep,
} from "@/lib/roofs";
import {
  applyEdit,
  fromRoofRow,
  mergeImport,
  roofTables,
  tierCounts,
  toRoofRow,
  validateRoofRecord,
  type RoofEntity,
  type RoofEntityMap,
} from "@/lib/roofs-records";
import { readAllRoofs } from "@/lib/roofs-data";

type Result<T> = { value: T; error: null } | { value: null; error: string };
type Session = Awaited<ReturnType<typeof ownerSession>>;

async function ownerSession() {
  if (!isSupabaseConfigured()) throw new Error("Live storage is not configured.");
  const db = await createClient();
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user || !isPortalOwner(user.email))
    throw new Error("Your session expired. Sign in again before saving.");
  return { db, uid: user.id };
}

/** Runs one owner-only action and turns a thrown error into a message. */
async function run<T>(work: (s: Session) => Promise<T>): Promise<Result<T>> {
  try {
    return { value: await work(await ownerSession()), error: null };
  } catch (error) {
    return { value: null, error: error instanceof Error ? error.message : "Could not save." };
  }
}

async function readOne<K extends RoofEntity>(
  { db, uid }: Session,
  entity: K,
  id: string,
): Promise<RoofEntityMap[K] | null> {
  const { data, error } = await db
    .from(roofTables[entity])
    .select("*")
    .eq("id", id)
    .eq("user_id", uid)
    .maybeSingle();
  if (error) throw new Error("Could not check what's saved. Try again.");
  return data ? fromRoofRow(entity, data) : null;
}

async function need<K extends RoofEntity>(s: Session, entity: K, id: string, label: string) {
  const found = await readOne(s, entity, id);
  if (!found) throw new Error(`That ${label} wasn't found.`);
  return found;
}

async function store<K extends RoofEntity>(
  { db, uid }: Session,
  entity: K,
  records: object[],
): Promise<RoofEntityMap[K][]> {
  if (!records.length) return [];
  const { data, error } = await db
    .from(roofTables[entity])
    .upsert(records.map((r) => ({ ...toRoofRow(entity, r), user_id: uid })))
    .select("*");
  // 23505 = the one-agreed-sale-per-pack index: another tab got there first.
  if (error?.code === "23505" && entity === "sales")
    throw new Error("This pack was just promised to someone else. Reload to see that sale.");
  if (error || !data) {
    console.error("Roof Leads save failed", roofTables[entity], error?.code);
    throw new Error("Could not save. Check that migration 0013 has run.");
  }
  return data.map((r) => fromRoofRow(entity, r));
}

async function packSales({ db, uid }: Session, packId: string): Promise<RoofSale[]> {
  const { rows, code } = await readAllRoofs(db, "sales", uid, { pack_id: packId });
  if (code) throw new Error("Could not check this pack's sales. Try again.");
  return rows;
}

// ---------- Changes made on the page ----------

export async function editPack(id: string, patch: Record<string, unknown>): Promise<Result<RoofPack>> {
  return run(async (s) => {
    const next = applyEdit("packs", await need(s, "packs", id, "pack"), patch);
    return (await store(s, "packs", [next]))[0];
  });
}

export async function editRoofer(id: string, patch: Record<string, unknown>): Promise<Result<Roofer>> {
  return run(async (s) => {
    const next = applyEdit("roofers", await need(s, "roofers", id, "company"), patch);
    return (await store(s, "roofers", [next]))[0];
  });
}

/** Adds a company found by hand. Every field typed in is kept through later imports. */
export async function addRoofer(input: Record<string, unknown>): Promise<Result<Roofer>> {
  return run(async (s) => {
    const record = validateRoofRecord("roofers", { ...input, id: crypto.randomUUID() }) as Roofer;
    return (await store(s, "roofers", [record]))[0];
  });
}

export async function logCall(id: string, status: CallStatus): Promise<Result<Roofer>> {
  return editRoofer(id, callOutcome(status, new Date(), todayISO()));
}

export async function getPackLeads(packId: string): Promise<Result<RoofLead[]>> {
  return run(async ({ db, uid }) => {
    const { rows, code } = await readAllRoofs(db, "leads", uid, { pack_id: packId });
    if (code) throw new Error("Could not load the leads. Try again.");
    return rows.sort((a, b) => a.position - b.position);
  });
}

// ---------- Sales ----------

export async function startSale(input: {
  packId: string;
  rooferId: string | null;
  buyer: string;
  price: number;
  note: string | null;
}): Promise<Result<{ sale: RoofSale; roofer: Roofer | null }>> {
  return run(async (s) => {
    const today = todayISO();
    const pack = await need(s, "packs", input.packId, "pack");
    const block = sellBlock(pack, await packSales(s, pack.id), today);
    if (block) throw new Error(block);
    const roofer = input.rooferId ? await need(s, "roofers", input.rooferId, "company") : null;
    const record = validateRoofRecord("sales", {
      id: crypto.randomUUID(),
      packId: pack.id,
      rooferId: roofer?.id ?? null,
      buyer: roofer?.company ?? input.buyer,
      price: input.price,
      note: input.note,
      status: "agreed",
      agreedOn: today,
    });
    const [sale] = await store(s, "sales", [record]);
    if (!roofer) return { sale, roofer: null };
    // The sale is saved by now, so a failed call-list update doesn't undo it.
    const next = applyEdit("roofers", roofer, callOutcome("sold", new Date(), today));
    const saved = await store(s, "roofers", [next]).catch(() => []);
    return { sale, roofer: saved[0] ?? null };
  });
}

export async function moveSale(id: string, step: SaleStep): Promise<Result<RoofSale>> {
  return run(async (s) => {
    const sale = await need(s, "sales", id, "sale");
    const pack = await need(s, "packs", sale.packId, "pack");
    return (await store(s, "sales", [advanceSale(sale, step, pack, todayISO())]))[0];
  });
}

/**
 * Drops a sale that was agreed but never paid, and puts the buyer back on the
 * call list. Paid sales stay on record.
 */
export async function cancelSale(id: string): Promise<Result<{ roofer: Roofer | null }>> {
  return run(async (s) => {
    const { data, error } = await s.db
      .from(roofTables.sales)
      .delete()
      .eq("id", id)
      .eq("user_id", s.uid)
      .eq("status", "agreed")
      .select("*");
    if (error) throw new Error("Could not cancel the sale.");
    if (!data?.length) throw new Error("Only a sale that hasn't been paid can be cancelled.");
    const { rooferId } = fromRoofRow("sales", data[0]);
    const roofer = rooferId ? await readOne(s, "roofers", rooferId).catch(() => null) : null;
    if (roofer?.status !== "sold") return { roofer: null };
    const next = applyEdit("roofers", roofer, callOutcome("negotiating", new Date(), todayISO()));
    const saved = await store(s, "roofers", [next]).catch(() => []);
    return { roofer: saved[0] ?? null };
  });
}

// ---------- Import ----------
// The page sends one pack at a time: begin, its leads in batches, then
// finish. Old leads are removed only at the end, so a failed import never
// leaves a pack short.

const MAX_BATCH = 250;
const checkBatch = (batch: string) => {
  if (!/^[A-Za-z0-9-]{8,60}$/.test(batch)) throw new Error("Bad import batch.");
};

/** Saves the pack's facts. `locked` means someone bought it, so its leads stay as sold. */
export async function importPack(
  input: Record<string, unknown>,
): Promise<Result<{ pack: RoofPack; locked: boolean }>> {
  return run(async (s) => {
    const id = String(input.id ?? "");
    const next = mergeImport("packs", await readOne(s, "packs", id), input, new Date());
    const locked = leadsLocked(id, await packSales(s, id));
    return { pack: (await store(s, "packs", [next]))[0], locked };
  });
}

export async function importLeads(
  packId: string,
  batch: string,
  leads: Record<string, unknown>[],
): Promise<Result<number>> {
  return run(async (s) => {
    checkBatch(batch);
    if (!Array.isArray(leads) || leads.length > MAX_BATCH)
      throw new Error(`Send at most ${MAX_BATCH} leads at a time.`);
    if (leadsLocked(packId, await packSales(s, packId)))
      throw new Error("This pack is sold, so its leads can't change.");
    const rows = leads.map((l) => ({
      ...toRoofRow("leads", validateRoofRecord("leads", { ...l, packId })),
      import_batch: batch,
      user_id: s.uid,
    }));
    const { error } = await s.db.from(roofTables.leads).upsert(rows);
    if (error) {
      console.error("Roof Leads import failed", error.code);
      throw new Error("Could not save the leads.");
    }
    return rows.length;
  });
}

/** Removes leads this import no longer has, then counts what's left. */
export async function finishPack(
  packId: string,
  batch: string,
  expected: number,
): Promise<Result<RoofPack>> {
  return run(async (s) => {
    checkBatch(batch);
    const pack = await need(s, "packs", packId, "pack");
    if (leadsLocked(packId, await packSales(s, packId)))
      throw new Error("This pack is sold, so its leads can't change.");
    const { count, error: countError } = await s.db
      .from(roofTables.leads)
      .select("id", { count: "exact", head: true })
      .eq("pack_id", packId)
      .eq("user_id", s.uid)
      .eq("import_batch", batch);
    if (countError || count !== expected)
      throw new Error("Some leads didn't save, so nothing old was removed. Import again.");
    const { error } = await s.db
      .from(roofTables.leads)
      .delete()
      .eq("pack_id", packId)
      .eq("user_id", s.uid)
      .or(`import_batch.is.null,import_batch.neq.${batch}`);
    if (error) throw new Error("Could not remove the old leads. Import again.");
    const { rows, code } = await readAllRoofs(s.db, "leads", s.uid, { pack_id: packId });
    if (code) throw new Error("Could not count the leads. Import again.");
    const next = { ...pack, ...tierCounts(rows.map((l) => l.tier)) };
    return (await store(s, "packs", [next]))[0];
  });
}

export async function importRoofers(list: Record<string, unknown>[]): Promise<Result<Roofer[]>> {
  return run(async (s) => {
    if (!Array.isArray(list) || list.length > MAX_BATCH)
      throw new Error(`Send at most ${MAX_BATCH} companies at a time.`);
    const { rows, code } = await readAllRoofs(s.db, "roofers", s.uid);
    if (code) throw new Error("Could not check the call list. Try again.");
    const saved = new Map(rows.map((r) => [r.id, r]));
    const now = new Date();
    return store(
      s,
      "roofers",
      list.map((r) => mergeImport("roofers", saved.get(String(r.id)) ?? null, r, now)),
    );
  });
}
