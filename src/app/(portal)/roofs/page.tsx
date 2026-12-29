import { Suspense } from "react";
import { connection } from "next/server";
import type { Metadata } from "next";
import RoofLeads from "@/components/RoofLeads";
import { getRoofData } from "@/lib/roofs-data";

export const metadata: Metadata = { title: "Roof Leads" };

async function Loader() {
  await connection();
  let data = null;
  try {
    data = await getRoofData();
  } catch (error) {
    console.error("Roof Leads load failed", error);
  }
  if (!data)
    return (
      <section className="empty-state card">
        <span className="eyebrow">Connection needs attention</span>
        <h1>Roof Leads didn&apos;t load.</h1>
        <p>Sign in again or try a reload. No sample data is shown in place of yours.</p>
      </section>
    );
  return <RoofLeads initial={data} />;
}

export default function Page() {
  return (
    <Suspense fallback={<div className="empty-state" aria-live="polite">Opening Roof Leads…</div>}>
      <Loader />
    </Suspense>
  );
}
