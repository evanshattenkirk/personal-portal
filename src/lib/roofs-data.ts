import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "./supabase/server";
import { isDemoMode, isPortalOwner, isSupabaseConfigured } from "./data";
import { roofsDemo } from "./roofs-demo";
import { emptyRoofs, type RoofData } from "./roofs";
import { fromRoofRow, roofTables, type RoofEntity, type RoofEntityMap } from "./roofs-records";

const PAGE = 1000;

/** Reads every matching row. Supabase returns at most 1,000 per request. */
export async function readAllRoofs<K extends RoofEntity>(
  db: SupabaseClient,
  entity: K,
  uid: string,
  match: Record<string, string> = {},
): Promise<{ rows: RoofEntityMap[K][]; code: string | null }> {
  const rows: RoofEntityMap[K][] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db
      .from(roofTables[entity])
      .select("*")
      .match({ ...match, user_id: uid })
      .order("id")
      .range(from, from + PAGE - 1);
    if (error) return { rows: [], code: error.code || "unknown" };
    rows.push(...(data ?? []).map((r) => fromRoofRow(entity, r)));
    if ((data ?? []).length < PAGE) return { rows, code: null };
  }
}

/**
 * The signed-in owner's packs, companies and sales. Leads load one pack at a
 * time. Before migration 0013, returns ready: false instead of failing.
 */
export async function getRoofData(): Promise<RoofData> {
  if (isDemoMode()) return roofsDemo().data;
  if (!isSupabaseConfigured()) throw new Error("The portal database is not configured.");
  const db = await createClient();
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user || !isPortalOwner(user.email))
    throw new Error("Sign in with the owner account to load Roof Leads.");
  const [packs, roofers, sales] = await Promise.all([
    readAllRoofs(db, "packs", user.id),
    readAllRoofs(db, "roofers", user.id),
    readAllRoofs(db, "sales", user.id),
  ]);
  for (const { code } of [packs, roofers, sales]) {
    if (!code) continue;
    // 42P01 = table missing: the migration hasn't run yet.
    if (code === "42P01" || code === "PGRST205") return emptyRoofs(false);
    console.error("Roof Leads read failed", code);
    throw new Error("Your roof leads could not be loaded.");
  }
  return {
    demo: false,
    ready: true,
    packs: packs.rows,
    roofers: roofers.rows,
    sales: sales.rows,
  };
}
