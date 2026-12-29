"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CALL_LABEL,
  CALL_STATUS,
  advanceSale,
  callOutcome,
  canDownload,
  closed,
  countyKey,
  countyName,
  deliveryCsv,
  dueFollowUps,
  firstCalls,
  leadsLocked,
  moneySummary,
  packName,
  packState,
  sellBlock,
  telHref,
  type CallStatus,
  type PackState,
  type RoofData,
  type RoofLead,
  type RoofPack,
  type RoofSale,
  type Roofer,
  type SaleStep,
} from "@/lib/roofs";
import {
  applyEdit,
  mergeImport,
  parseRoofImport,
  tierCounts,
  validateRoofRecord,
  type RoofImport,
} from "@/lib/roofs-records";
import {
  addRoofer,
  cancelSale,
  editPack,
  editRoofer,
  finishPack,
  getPackLeads,
  importLeads,
  importPack,
  importRoofers,
  logCall,
  moveSale,
  startSale,
} from "@/app/roof-actions";
import { roofsDemo } from "@/lib/roofs-demo";
import { daysUntil, fmtDate, fmtMoney, todayISO } from "@/lib/model";
import { Action, Empty, RecordForm, SectionTitle, type Field } from "./Kit";

const TABS = [
  ["today", "Today"],
  ["packs", "Packs"],
  ["calls", "Call list"],
  ["sales", "Sales"],
] as const;
type Tab = (typeof TABS)[number][0];

const DEMO_KEY = "roofs-fictional-demo-v1";
type DemoStore = { data: RoofData; leads: RoofLead[] };
type SaleInput = Parameters<typeof startSale>[0];

/** Only what the form changed, so an import that ran since isn't undone. */
const changes = (before: object, after: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(after).filter(([k, v]) => v !== (before as Record<string, unknown>)[k]),
  );

const STATE_BADGE: Record<PackState, [string, string]> = {
  available: ["success", "Ready to sell"],
  reserved: ["warning", "Reserved"],
  sold: ["neutral", "Sold"],
  hold: ["coral", "On hold"],
  draft: ["neutral", "Draft"],
};

/** Every change goes through here: the server in live mode, this browser in the demo. */
function useRoofs(initial: RoofData) {
  const [data, setData] = useState(initial);
  const demo = useRef<DemoStore | null>(null);

  useEffect(() => {
    if (!initial.demo) return;
    demo.current = roofsDemo(todayISO());
    try {
      const raw = localStorage.getItem(DEMO_KEY);
      if (raw) demo.current = JSON.parse(raw);
    } catch {
      /* demo storage is optional */
    }
    // Demo saves live in localStorage, which only exists after hydration.
    setData(demo.current!.data);
  }, [initial]);

  const api = useMemo(() => {
    const put = <T extends { id: string }>(list: T[], item: T) =>
      list.some((x) => x.id === item.id)
        ? list.map((x) => (x.id === item.id ? item : x))
        : [...list, item];
    const patch = (change: (d: RoofData) => RoofData) => {
      if (demo.current) {
        demo.current.data = change(demo.current.data);
        try {
          localStorage.setItem(DEMO_KEY, JSON.stringify(demo.current));
        } catch {
          /* too big or blocked: the demo still works until a reload */
        }
      }
      setData(change);
    };
    async function unwrap<T>(call: Promise<{ value: T | null; error: string | null }>): Promise<T> {
      const { value, error } = await call;
      if (error || value == null) throw new Error(error ?? "Could not save.");
      return value;
    }
    const find = <T extends { id: string }>(list: T[], id: string) => {
      const item = list.find((x) => x.id === id);
      if (!item) throw new Error("That record wasn't found.");
      return item;
    };
    const savePack = (p: RoofPack) => patch((d) => ({ ...d, packs: put(d.packs, p) }));
    const saveRoofer = (r: Roofer) => patch((d) => ({ ...d, roofers: put(d.roofers, r) }));
    const saveSale = (s: RoofSale) => patch((d) => ({ ...d, sales: put(d.sales, s) }));

    return {
      async pack(id: string, change: Record<string, unknown>) {
        const d = demo.current;
        savePack(
          d ? applyEdit("packs", find(d.data.packs, id), change) : await unwrap(editPack(id, change)),
        );
      },
      async roofer(id: string, change: Record<string, unknown>) {
        const d = demo.current;
        saveRoofer(
          d
            ? applyEdit("roofers", find(d.data.roofers, id), change)
            : await unwrap(editRoofer(id, change)),
        );
      },
      async addRoofer(input: Record<string, unknown>) {
        saveRoofer(
          demo.current
            ? ({
                ...validateRoofRecord("roofers", { ...input, id: crypto.randomUUID() }),
                edited: [],
              } as unknown as Roofer)
            : await unwrap(addRoofer(input)),
        );
      },
      async call(id: string, status: CallStatus) {
        const d = demo.current;
        saveRoofer(
          d
            ? applyEdit("roofers", find(d.data.roofers, id), callOutcome(status, new Date(), todayISO()))
            : await unwrap(logCall(id, status)),
        );
      },
      async leads(packId: string): Promise<RoofLead[]> {
        if (demo.current) return demo.current.leads.filter((l) => l.packId === packId);
        return unwrap(getPackLeads(packId));
      },
      async sell(input: SaleInput) {
        const d = demo.current;
        if (!d) {
          const { sale, roofer } = await unwrap(startSale(input));
          saveSale(sale);
          if (roofer) saveRoofer(roofer);
          return;
        }
        const today = todayISO();
        const block = sellBlock(find(d.data.packs, input.packId), d.data.sales, today);
        if (block) throw new Error(block);
        const buyer = input.rooferId ? find(d.data.roofers, input.rooferId) : null;
        saveSale(
          validateRoofRecord("sales", {
            ...input,
            buyer: buyer?.company ?? input.buyer,
            id: crypto.randomUUID(),
            agreedOn: today,
          }) as RoofSale,
        );
        if (buyer) saveRoofer(applyEdit("roofers", buyer, callOutcome("sold", new Date(), today)));
      },
      async move(id: string, step: SaleStep) {
        const d = demo.current;
        if (!d) return saveSale(await unwrap(moveSale(id, step)));
        const sale = find(d.data.sales, id);
        saveSale(advanceSale(sale, step, find(d.data.packs, sale.packId), todayISO()));
      },
      async cancel(id: string) {
        const d = demo.current;
        let roofer: Roofer | null = null;
        if (d) {
          const { rooferId } = find(d.data.sales, id);
          const buyer = d.data.roofers.find((r) => r.id === rooferId && r.status === "sold");
          if (buyer)
            roofer = applyEdit("roofers", buyer, callOutcome("negotiating", new Date(), todayISO()));
        } else roofer = (await unwrap(cancelSale(id))).roofer;
        patch((x) => ({ ...x, sales: x.sales.filter((s) => s.id !== id) }));
        if (roofer) saveRoofer(roofer);
      },
      /** Returns the packs it left alone because they're sold. */
      async importFile(file: RoofImport, progress: (text: string) => void) {
        const locked: string[] = [];
        for (const [i, { pack, leads }] of file.packs.entries()) {
          progress(`Pack ${i + 1} of ${file.packs.length}`);
          const d = demo.current;
          if (d) {
            const before = d.data.packs.find((p) => p.id === pack.id) ?? null;
            const next = mergeImport("packs", before, pack, new Date());
            if (leadsLocked(next.id, d.data.sales)) {
              locked.push(packName(next));
              savePack(next);
              continue;
            }
            if (!leads) {
              savePack(next);
              continue;
            }
            d.leads = [
              ...d.leads.filter((l) => l.packId !== next.id),
              ...(leads as unknown as RoofLead[]),
            ];
            savePack({ ...next, ...tierCounts(leads.map((l) => l.tier as string | null)) });
            continue;
          }
          const saved = await unwrap(importPack(pack));
          savePack(saved.pack);
          if (saved.locked) {
            locked.push(packName(saved.pack));
            continue;
          }
          if (!leads) continue;
          const batch = crypto.randomUUID();
          for (let at = 0; at < leads.length; at += 200)
            await unwrap(importLeads(saved.pack.id, batch, leads.slice(at, at + 200)));
          savePack(await unwrap(finishPack(saved.pack.id, batch, leads.length)));
        }
        for (let at = 0; at < file.roofers.length; at += 200) {
          progress(`Companies ${at + 1} to ${Math.min(at + 200, file.roofers.length)} of ${file.roofers.length}`);
          const chunk = file.roofers.slice(at, at + 200);
          const d = demo.current;
          const saved = d
            ? chunk.map((r) =>
                mergeImport("roofers", d.data.roofers.find((x) => x.id === r.id) ?? null, r, new Date()),
              )
            : await unwrap(importRoofers(chunk));
          patch((x) => ({ ...x, roofers: saved.reduce(put, x.roofers) }));
        }
        return locked;
      },
    };
  }, []);

  return { data, api };
}
type Api = ReturnType<typeof useRoofs>["api"];

export default function RoofLeads({ initial }: { initial: RoofData }) {
  const { data, api } = useRoofs(initial);
  const [tab, setTab] = useState<Tab>("today");
  const [packId, setPackId] = useState<string | null>(null);
  const [selling, setSelling] = useState<{ pack: RoofPack; rooferId?: string } | null>(null);
  const today = todayISO();
  const pack = data.packs.find((p) => p.id === packId) ?? null;
  const go = useCallback((t: Tab) => {
    setPackId(null);
    setTab(t);
  }, []);
  const openPack = useCallback((id: string) => {
    setPackId(id);
    setTab("packs");
    window.scrollTo({ top: 0 });
  }, []);

  if (!data.ready)
    return (
      <>
        <Heading />
        <div className="notice warning">
          The Roof Leads tables aren&apos;t set up yet. Run{" "}
          <code>supabase/migrations/0013_roof_leads.sql</code> in the Supabase SQL editor, then
          reload. The rest of the portal is unaffected.
        </div>
      </>
    );

  return (
    <>
      <Heading right={<ImportButton api={api} />} />
      {data.demo && (
        <p className="notice" style={{ marginBottom: 16 }}>
          Demo: fictional counties, companies and homes. Changes save in this browser only.
        </p>
      )}
      <div className="trip-tabs" role="tablist" aria-label="Roof Leads sections">
        {TABS.map(([id, label]) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            className={tab === id ? "active" : ""}
            onClick={() => go(id)}
          >
            {label}
          </button>
        ))}
      </div>
      {!data.packs.length && !data.roofers.length ? (
        <Empty title="Nothing imported yet">
          Choose Import and pick the portal_import.json file to load your packs and call list.
        </Empty>
      ) : (
        <>
          {tab === "today" && <Today data={data} today={today} api={api} go={go} openPack={openPack} />}
          {tab === "packs" &&
            (pack ? (
              <PackDetail
                key={pack.id}
                pack={pack}
                data={data}
                today={today}
                api={api}
                back={() => setPackId(null)}
                sell={(rooferId) => setSelling({ pack, rooferId })}
              />
            ) : (
              <Packs data={data} today={today} openPack={openPack} />
            ))}
          {tab === "calls" && <Calls data={data} today={today} api={api} />}
          {tab === "sales" && <Sales data={data} today={today} api={api} openPack={openPack} />}
        </>
      )}
      {selling && (
        <SaleForm
          pack={selling.pack}
          rooferId={selling.rooferId}
          roofers={data.roofers}
          onClose={() => setSelling(null)}
          onSave={api.sell}
        />
      )}
    </>
  );
}

function Heading({ right }: { right?: React.ReactNode }) {
  return (
    <div className="page-heading">
      <div>
        <span className="eyebrow">Packs, calls and sales</span>
        <h1>Roof Leads.</h1>
        <p className="page-intro">
          What&apos;s ready to sell in each county, who to call about it, and who bought what.
        </p>
      </div>
      {right}
    </div>
  );
}

function ImportButton({ api }: { api: Api }) {
  const input = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState<{ text: string; kind: "busy" | "done" | "error" } | null>(null);
  const busy = status?.kind === "busy";
  async function load(file: File) {
    try {
      setStatus({ text: "Checking the file", kind: "busy" });
      const parsed = parseRoofImport(await file.text());
      const locked = await api.importFile(parsed, (text) => setStatus({ text, kind: "busy" }));
      setStatus({
        kind: "done",
        text:
          `Imported ${parsed.packs.length} packs and ${parsed.roofers.length} companies.` +
          (locked.length ? ` Leads left as sold: ${locked.join(", ")}.` : ""),
      });
    } catch (e) {
      setStatus({ text: e instanceof Error ? e.message : "The import failed.", kind: "error" });
    }
  }
  return (
    <div className="rl-import">
      <input
        ref={input}
        type="file"
        accept=".json,application/json"
        hidden
        aria-label="Import file"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void load(file);
        }}
      />
      <button className="button secondary" disabled={busy} onClick={() => input.current?.click()}>
        {busy ? "Importing…" : "Import"}
      </button>
      {status && (
        <small role={status.kind === "error" ? "alert" : "status"} className={status.kind === "error" ? "cf-bad" : "muted"}>
          {status.text}
        </small>
      )}
    </div>
  );
}

function Metric({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`metric ${strong ? "cf-strong" : ""}`}>
      <small>{label}</small>
      <strong>{value}</strong>
    </div>
  );
}

function StateBadge({ pack, sales, today }: { pack: RoofPack; sales: RoofSale[]; today: string }) {
  const { state, sale } = packState(pack, sales, today);
  const [tone, label] = STATE_BADGE[state];
  return (
    <span className={`badge ${tone}`}>
      {label}
      {sale ? `: ${sale.buyer}` : ""}
    </span>
  );
}

// ---------- Today ----------

function Today({
  data,
  today,
  api,
  go,
  openPack,
}: {
  data: RoofData;
  today: string;
  api: Api;
  go: (t: Tab) => void;
  openPack: (id: string) => void;
}) {
  const money = moneySummary(data, today);
  const due = dueFollowUps(data.roofers, today);
  const first = firstCalls(data, today);
  const toDeliver = data.sales.filter((s) => s.status === "paid");
  return (
    <>
      <div className="metrics cf-metrics">
        <Metric label="Packs ready to sell" value={String(money.availableCount)} />
        <Metric label="Leads in those packs" value={money.leadsReady.toLocaleString("en-US")} />
        <Metric label="Asking price, all ready packs" value={fmtMoney(money.availableValue)} />
        <Metric label="Agreed, not paid" value={fmtMoney(money.waiting)} />
        <Metric label="Collected this month" value={fmtMoney(money.collectedThisMonth)} strong />
        <Metric label="Collected in total" value={fmtMoney(money.collected)} />
      </div>
      {toDeliver.length > 0 && (
        <section className="card" style={{ marginBottom: 20 }}>
          <SectionTitle eyebrow="Paid and waiting" title="Send these packs" />
          {toDeliver.map((s) => (
            <SaleRow key={s.id} sale={s} data={data} api={api} openPack={openPack} />
          ))}
        </section>
      )}
      <SectionTitle eyebrow="Due today or earlier" title={`Follow-ups (${due.length})`} />
      <RooferList roofers={due} data={data} today={today} api={api} empty="No follow-ups are due." />
      <SectionTitle
        eyebrow="Never called, with a pack ready in their county"
        title={`First calls (${first.length})`}
        action={
          <button className="text-link" onClick={() => go("calls")}>
            Full call list →
          </button>
        }
      />
      <RooferList
        roofers={first.slice(0, 10)}
        data={data}
        today={today}
        api={api}
        empty="Nobody new to call. Packs on hold don't add calls until they're ready."
      />
    </>
  );
}

// ---------- Packs ----------

function Packs({
  data,
  today,
  openPack,
}: {
  data: RoofData;
  today: string;
  openPack: (id: string) => void;
}) {
  const [state, setState] = useState("");
  const [show, setShow] = useState<PackState | "">("");
  const states = [...new Set(data.packs.map((p) => p.state))].sort();
  const rows = data.packs
    .filter((p) => (!state || p.state === state) && (!show || packState(p, data.sales, today).state === show))
    .sort(
      (a, b) =>
        a.state.localeCompare(b.state) ||
        a.county.localeCompare(b.county) ||
        packName(a).localeCompare(packName(b)),
    );
  const counties = Map.groupBy(rows, countyKey);
  return (
    <>
      <div className="toolbar">
        <select aria-label="State" value={state} onChange={(e) => setState(e.target.value)}>
          <option value="">All states</option>
          {states.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <select
          aria-label="Pack status"
          value={show}
          onChange={(e) => setShow(e.target.value as PackState | "")}
        >
          <option value="">Every status</option>
          {(Object.keys(STATE_BADGE) as PackState[]).map((s) => (
            <option key={s} value={s}>
              {STATE_BADGE[s][1]}
            </option>
          ))}
        </select>
      </div>
      <div className="rl-counties">
        {[...counties.values()].map((packs) => {
          const callable = data.roofers.filter((r) => countyKey(r) === countyKey(packs[0]) && !closed(r));
          return (
            <section className="card" key={countyKey(packs[0])}>
              <div className="card-header">
                <h3>{countyName(packs[0])}</h3>
                <span className="muted cf-small">{callable.length} to call</span>
              </div>
              {packs.map((p) => (
                <button key={p.id} className="rl-pack" onClick={() => openPack(p.id)}>
                  <span>
                    <strong>{packName(p)}</strong>
                    <small>
                      {p.leadCount} leads · {p.confirmedCount} confirmed
                      {p.roofsGraded ? ` · from ${p.roofsGraded} roofs graded` : ""}
                    </small>
                    <StateBadge pack={p} sales={data.sales} today={today} />
                  </span>
                  <b>{p.price == null ? "No price" : fmtMoney(p.price)}</b>
                </button>
              ))}
            </section>
          );
        })}
      </div>
      {!rows.length && <Empty title="No packs match" />}
    </>
  );
}

const PACK_FIELDS: Field[] = [
  { key: "price", label: "Price ($)", type: "number" },
  { key: "exclusiveDays", label: "Exclusive for (days)", type: "number", required: true, step: "1" },
  {
    key: "status",
    label: "Status",
    required: true,
    options: [
      { value: "ready", label: "Ready to sell" },
      { value: "hold", label: "On hold" },
      { value: "draft", label: "Draft" },
    ],
  },
  { key: "notes", label: "Your notes", type: "textarea" },
];

function PackDetail({
  pack,
  data,
  today,
  api,
  back,
  sell,
}: {
  pack: RoofPack;
  data: RoofData;
  today: string;
  api: Api;
  back: () => void;
  sell: (rooferId?: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [leads, setLeads] = useState<RoofLead[] | null>(null);
  const [error, setError] = useState("");
  const block = sellBlock(pack, data.sales, today);
  const roofers = data.roofers
    .filter((r) => countyKey(r) === countyKey(pack))
    .sort((a, b) => Number(closed(a)) - Number(closed(b)) || a.priority - b.priority);

  useEffect(() => {
    let live = true;
    api.leads(pack.id).then(
      (rows) => live && setLeads(rows),
      (e) => live && setError(e instanceof Error ? e.message : "Could not load the leads."),
    );
    return () => {
      live = false;
    };
    // importedAt changes when a fresh import replaced the leads.
  }, [api, pack.id, pack.importedAt, pack.leadCount]);

  return (
    <>
      <button className="text-link" onClick={back}>
        ← All packs
      </button>
      <div className="card rl-detail">
        <div className="card-header">
          <div>
            <span className="eyebrow">{countyName(pack)}</span>
            <h2>{packName(pack)}</h2>
          </div>
          <StateBadge pack={pack} sales={data.sales} today={today} />
        </div>
        <div className="cf-facts">
          <div>
            <small>Price</small>
            <strong>{pack.price == null ? "Not set" : fmtMoney(pack.price)}</strong>
            {pack.price != null && pack.leadCount > 0 && (
              <span className="muted cf-small">{fmtMoney(Math.round((pack.price / pack.leadCount) * 100) / 100)} per lead</span>
            )}
          </div>
          <div>
            <small>Leads</small>
            <strong>{pack.leadCount}</strong>
            <span className="muted cf-small">
              {pack.confirmedCount} confirmed · {pack.likelyCount} likely
            </span>
          </div>
          <div>
            <small>Roofs graded</small>
            <strong>{pack.roofsGraded ?? "Not recorded"}</strong>
          </div>
          <div>
            <small>Exclusive for</small>
            <strong>{pack.exclusiveDays} days</strong>
          </div>
        </div>
        {pack.statusNote && <p className={`notice ${pack.status === "hold" ? "warning" : ""}`}>{pack.statusNote}</p>}
        {pack.notes && <p className="rl-notes">{pack.notes}</p>}
        <div className="card-actions cf-actions">
          <button className="button" disabled={Boolean(block)} title={block ?? undefined} onClick={() => sell()}>
            Record a sale
          </button>
          <button className="button secondary" onClick={() => setEditing(true)}>
            Edit price and status
          </button>
          {block && <span className="muted cf-small">{block}</span>}
        </div>
      </div>
      <SectionTitle eyebrow="In this county" title={`Companies to call (${roofers.length})`} />
      <RooferList
        roofers={roofers}
        data={data}
        today={today}
        api={api}
        empty="No companies are on file for this county yet."
        sell={block ? undefined : sell}
      />
      <SectionTitle eyebrow="Private until paid" title="Leads" />
      {error && <p role="alert" className="notice danger">{error}</p>}
      {!leads && !error && <p className="muted">Loading leads…</p>}
      {leads && leads.length > 0 && <LeadTable leads={leads} />}
      {leads && !leads.length && <Empty title="No leads in this pack" />}
      {editing && (
        <RecordForm
          title={packName(pack)}
          fields={PACK_FIELDS}
          initial={{ ...pack }}
          onClose={() => setEditing(false)}
          onSave={(r) => api.pack(pack.id, changes(pack, r))}
        />
      )}
    </>
  );
}

function LeadTable({ leads }: { leads: RoofLead[] }) {
  const has = (key: keyof RoofLead) => leads.some((l) => l[key] != null);
  return (
    <div className="card table-scroll" tabIndex={0} role="region" aria-label="Leads">
      <table className="ledger-table rl-table">
        <thead>
          <tr>
            <th>Home</th>
            <th>Owner</th>
            <th>Built</th>
            {has("lastPermit") && <th>Last roof permit</th>}
            <th>Wear</th>
            <th>What the photos show</th>
          </tr>
        </thead>
        <tbody>
          {leads.map((l) => (
            <tr key={l.id}>
              <td>
                {l.mapUrl ? (
                  <a className="text-link" href={l.mapUrl} target="_blank" rel="noreferrer">
                    {l.address}
                  </a>
                ) : (
                  <strong>{l.address}</strong>
                )}
                <br />
                {l.tier && (
                  <span className={`badge ${l.tier === "Confirmed" ? "success" : "neutral"}`}>{l.tier}</span>
                )}
              </td>
              <td>{l.owner ?? "Not on file"}</td>
              <td>{l.yearBuilt ?? ""}</td>
              {has("lastPermit") && <td>{l.lastPermit ?? ""}</td>}
              <td>{l.wear ?? ""}</td>
              <td>
                {l.shows}
                {l.checkFirst && <span className="cf-bad rl-check">Check first: {l.checkFirst}</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ---------- Call list ----------

function Calls({ data, today, api }: { data: RoofData; today: string; api: Api }) {
  const [county, setCounty] = useState("");
  const [status, setStatus] = useState<CallStatus | "">("");
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false);
  const counties = [
    ...new Map([...data.packs, ...data.roofers].map((x) => [countyKey(x), countyName(x)])),
  ].sort((a, b) => a[1].localeCompare(b[1]));
  const q = query.trim().toLowerCase();
  const rows = data.roofers
    .filter(
      (r) =>
        (!county || countyKey(r) === county) &&
        (!status || r.status === status) &&
        (!q || [r.company, r.contactName, r.office, r.phone].some((v) => v?.toLowerCase().includes(q))),
    )
    .sort(
      (a, b) =>
        countyName(a).localeCompare(countyName(b)) ||
        a.priority - b.priority ||
        a.company.localeCompare(b.company),
    );
  return (
    <>
      <div className="toolbar">
        <input
          type="search"
          placeholder="Search companies"
          aria-label="Search companies"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <select aria-label="County" value={county} onChange={(e) => setCounty(e.target.value)}>
          <option value="">All counties</option>
          {counties.map(([key, name]) => (
            <option key={key} value={key}>
              {name}
            </option>
          ))}
        </select>
        <select
          aria-label="Call status"
          value={status}
          onChange={(e) => setStatus(e.target.value as CallStatus | "")}
        >
          <option value="">Every status</option>
          {CALL_STATUS.map((s) => (
            <option key={s} value={s}>
              {CALL_LABEL[s]}
            </option>
          ))}
        </select>
        <button className="button small" onClick={() => setAdding(true)}>
          Add company
        </button>
      </div>
      <p className="muted cf-small" style={{ marginBottom: 14 }}>
        {rows.length} {rows.length === 1 ? "company" : "companies"} ·{" "}
        {rows.filter((r) => !r.phone).length} without a phone number
      </p>
      <RooferList roofers={rows} data={data} today={today} api={api} empty="No companies match." />
      {adding && (
        <RecordForm
          title="Add a company"
          fields={[
            { key: "place", label: "County", required: true, options: counties.map(([value, label]) => ({ value, label })) },
            ...ROOFER_FIELDS,
          ]}
          initial={{ place: county, status: "not_called", priority: 2 }}
          onClose={() => setAdding(false)}
          onSave={async (r) => {
            const place = [...data.packs, ...data.roofers].find((x) => countyKey(x) === r.place);
            if (!place) throw new Error("Pick a county.");
            await api.addRoofer({ ...r, state: place.state, county: place.county });
          }}
        />
      )}
    </>
  );
}

const ROOFER_FIELDS: Field[] = [
  { key: "company", label: "Company", required: true },
  { key: "contactName", label: "Contact" },
  { key: "phone", label: "Phone", type: "tel" },
  { key: "email", label: "Email", type: "email" },
  { key: "website", label: "Website", type: "url" },
  { key: "license", label: "License" },
  { key: "office", label: "Office" },
  { key: "priority", label: "Priority (1 is best)", type: "number", min: 1, max: 3, step: "1" },
  {
    key: "status",
    label: "Status",
    required: true,
    options: CALL_STATUS.map((value) => ({ value, label: CALL_LABEL[value] })),
  },
  { key: "nextOn", label: "Call again on", type: "date" },
  { key: "nextStep", label: "Next step" },
  { key: "notes", label: "Your notes", type: "textarea" },
];

const PAGE_SIZE = 40;

function RooferList({
  roofers,
  data,
  today,
  api,
  empty,
  sell,
}: {
  roofers: Roofer[];
  data: RoofData;
  today: string;
  api: Api;
  empty: string;
  sell?: (rooferId: string) => void;
}) {
  const [editing, setEditing] = useState<Roofer | null>(null);
  const [limit, setLimit] = useState(PAGE_SIZE);
  if (!roofers.length) return <p className="muted">{empty}</p>;
  return (
    <>
      <div className="cf-list">
        {roofers.slice(0, limit).map((r) => (
          <RooferRow
            key={r.id}
            roofer={r}
            packs={data.packs.filter(
              (p) => countyKey(p) === countyKey(r) && !sellBlock(p, data.sales, today),
            )}
            today={today}
            api={api}
            edit={() => setEditing(r)}
            sell={sell}
          />
        ))}
      </div>
      {roofers.length > limit && (
        <button className="button secondary rl-more" onClick={() => setLimit(limit + PAGE_SIZE)}>
          Show more ({roofers.length - limit} left)
        </button>
      )}
      {editing && (
        <RecordForm
          title={editing.company}
          fields={ROOFER_FIELDS}
          initial={{ ...editing }}
          onClose={() => setEditing(null)}
          onSave={(r) => api.roofer(editing.id, changes(editing, r))}
        />
      )}
    </>
  );
}

function RooferRow({
  roofer: r,
  packs,
  today,
  api,
  edit,
  sell,
}: {
  roofer: Roofer;
  packs: RoofPack[];
  today: string;
  api: Api;
  edit: () => void;
  sell?: (rooferId: string) => void;
}) {
  const tel = r.phone ? telHref(r.phone) : null;
  const late = r.nextOn ? daysUntil(r.nextOn) : null;
  const about = [countyName(r), r.contactName, r.office, r.rating].filter(Boolean).join(" · ");
  const licensed = [
    r.license && `License ${r.license}`,
    r.licenseStatus,
    r.since && (/^\d{4}$/.test(r.since) ? `Since ${r.since}` : r.since),
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <article className="card cf-row rl-roofer">
      <div className="cf-row-main">
        <strong>{r.company}</strong>
        <div className="muted cf-small">{about}</div>
        {licensed && <div className="muted cf-small">{licensed}</div>}
        {r.whyCall && <p className="cf-small">{r.whyCall}</p>}
        {r.buyingSignals && <p className="cf-small">{r.buyingSignals}</p>}
        {r.redFlags && <p className="cf-small cf-bad">Watch out: {r.redFlags}</p>}
        {r.research && (
          <details className="cf-small rl-research">
            <summary>More research</summary>
            <p className="rl-notes">{r.research}</p>
          </details>
        )}
        {r.notes && <p className="cf-small rl-notes">{r.notes}</p>}
        <div className="cf-tags">
          <span className={`badge ${r.status === "sold" ? "success" : r.status === "no" ? "coral" : "neutral"}`}>
            {CALL_LABEL[r.status]}
          </span>
          <span className="badge neutral">Priority {r.priority}</span>
          {r.nextOn && !closed(r) && (
            <span className={`badge ${r.nextOn <= today ? "warning" : "neutral"}`}>
              {late === 0 ? "Call today" : late! < 0 ? `Due ${fmtDate(r.nextOn)}` : `Call ${fmtDate(r.nextOn)}`}
              {r.nextStep ? `: ${r.nextStep}` : ""}
            </span>
          )}
          {packs.map((p) => (
            <span className="badge success" key={p.id}>
              {packName(p)} · {p.leadCount} leads{p.price == null ? "" : ` · ${fmtMoney(p.price)}`}
            </span>
          ))}
        </div>
      </div>
      <div className="rl-phone">
        {tel ? (
          <a className="button" href={tel}>
            Call {r.phone}
          </a>
        ) : (
          <span className="muted cf-small">{r.phone ?? "No phone yet"}</span>
        )}
        {r.website && (
          <a className="text-link" href={r.website} target="_blank" rel="noreferrer">
            Website ↗
          </a>
        )}
        {r.email && (
          <a className="text-link" href={`mailto:${r.email}`}>
            Email
          </a>
        )}
      </div>
      <div className="cf-row-actions">
        {!closed(r) &&
          (["voicemail", "sample_sent", "not_now", "no"] as const).map((s) => (
            <Action key={s} className="button secondary small" onClick={() => api.call(r.id, s)}>
              {CALL_LABEL[s]}
            </Action>
          ))}
        {sell && r.status !== "no" && (
          <button className="button small" onClick={() => sell(r.id)}>
            Record a sale
          </button>
        )}
        <button className="button ghost small" onClick={edit}>
          Edit or add notes
        </button>
      </div>
    </article>
  );
}

// ---------- Sales ----------

function SaleForm({
  pack,
  rooferId,
  roofers,
  onClose,
  onSave,
}: {
  pack: RoofPack;
  rooferId?: string;
  roofers: Roofer[];
  onClose: () => void;
  onSave: (input: SaleInput) => Promise<void>;
}) {
  const local = roofers.filter((r) => countyKey(r) === countyKey(pack));
  const rest = roofers.filter((r) => countyKey(r) !== countyKey(pack));
  const byName = (a: Roofer, b: Roofer) => a.company.localeCompare(b.company);
  return (
    <RecordForm
      title={`Sell ${packName(pack)}`}
      fields={[
        {
          key: "rooferId",
          label: "Buyer on your call list",
          options: [
            ...local.sort(byName).map((r) => ({ value: r.id, label: r.company })),
            ...rest.sort(byName).map((r) => ({ value: r.id, label: `${r.company} (${countyName(r)})` })),
          ],
        },
        { key: "buyer", label: "Or another buyer", hint: "Used only when no company is picked." },
        { key: "price", label: "Price agreed ($)", type: "number", required: true },
        { key: "note", label: "Note", type: "textarea" },
      ]}
      initial={{ rooferId: rooferId ?? null, buyer: null, price: pack.price, note: null }}
      onClose={onClose}
      onSave={async (r) => {
        if (!r.rooferId && !r.buyer) throw new Error("Pick or type the buyer.");
        await onSave({
          packId: pack.id,
          rooferId: (r.rooferId as string | null) ?? null,
          buyer: String(r.buyer ?? ""),
          price: Number(r.price),
          note: (r.note as string | null) ?? null,
        });
      }}
    />
  );
}

function Sales({
  data,
  today,
  api,
  openPack,
}: {
  data: RoofData;
  today: string;
  api: Api;
  openPack: (id: string) => void;
}) {
  const money = moneySummary(data, today);
  const rows = [...data.sales].sort((a, b) => b.agreedOn.localeCompare(a.agreedOn));
  return (
    <>
      <div className="metrics cf-metrics">
        <Metric label="Collected in total" value={fmtMoney(money.collected)} strong />
        <Metric label="Collected this month" value={fmtMoney(money.collectedThisMonth)} />
        <Metric label="Agreed, not paid" value={fmtMoney(money.waiting)} />
        <Metric label="Paid, not sent" value={String(money.toDeliver)} />
      </div>
      <section className="card">
        {rows.map((s) => (
          <SaleRow key={s.id} sale={s} data={data} api={api} openPack={openPack} />
        ))}
        {!rows.length && (
          <Empty title="No sales yet">Open a pack and choose Record a sale when someone says yes.</Empty>
        )}
      </section>
    </>
  );
}

const SALE_BADGE = {
  agreed: ["warning", "Waiting for payment"],
  paid: ["coral", "Paid: send the pack"],
  delivered: ["success", "Delivered"],
  refunded: ["neutral", "Refunded"],
} as const;

function SaleRow({
  sale,
  data,
  api,
  openPack,
}: {
  sale: RoofSale;
  data: RoofData;
  api: Api;
  openPack: (id: string) => void;
}) {
  const pack = data.packs.find((p) => p.id === sale.packId);
  const buyer = data.roofers.find((r) => r.id === sale.rooferId);
  const [tone, label] = SALE_BADGE[sale.status];
  const confirmed = (text: string, work: () => Promise<void>) => async () => {
    if (window.confirm(text)) await work();
  };
  return (
    <div className="rl-sale">
      <div>
        <strong>{sale.buyer}</strong> <span className={`badge ${tone}`}>{label}</span>
        <div className="muted cf-small">
          <button className="text-link" onClick={() => openPack(sale.packId)}>
            {pack ? `${packName(pack)}, ${countyName(pack)}` : sale.packId}
          </button>
          {" · "}agreed {fmtDate(sale.agreedOn)}
          {sale.paidOn ? ` · paid ${fmtDate(sale.paidOn)}` : ""}
          {sale.deliveredOn ? ` · sent ${fmtDate(sale.deliveredOn)}` : ""}
          {sale.exclusiveUntil ? ` · exclusive until ${fmtDate(sale.exclusiveUntil)}` : ""}
        </div>
        {buyer?.email && <div className="muted cf-small">{buyer.email}</div>}
        {sale.note && <p className="cf-small rl-notes">{sale.note}</p>}
      </div>
      <strong className="rl-price">{fmtMoney(sale.price)}</strong>
      <div className="cf-row-actions">
        {sale.status === "agreed" && (
          <>
            <Action className="button small" onClick={() => api.move(sale.id, "paid")}>
              Mark paid
            </Action>
            <Action
              className="button ghost small"
              onClick={confirmed("Cancel this sale and put the pack back up for sale?", () => api.cancel(sale.id))}
            >
              Cancel sale
            </Action>
          </>
        )}
        {canDownload(sale) && pack && (
          <Action
            className="button secondary small"
            onClick={async () => download(`${pack.id}-leads.csv`, deliveryCsv(await api.leads(pack.id)))}
          >
            Download the buyer&apos;s file
          </Action>
        )}
        {sale.status === "paid" && (
          <Action className="button small" onClick={() => api.move(sale.id, "delivered")}>
            Mark sent
          </Action>
        )}
        {canDownload(sale) && (
          <Action
            className="button ghost small"
            onClick={confirmed("Record a refund? The pack goes back up for sale.", () => api.move(sale.id, "refunded"))}
          >
            Refunded
          </Action>
        )}
      </div>
    </div>
  );
}

function download(name: string, csv: string) {
  // The byte-order mark makes Excel read accented names correctly.
  const url = URL.createObjectURL(new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
