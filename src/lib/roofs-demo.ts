// Fictional Roof Leads fixtures for demo mode. Places, companies, owners and
// phone numbers are made up; real records live only in Supabase.
import type { RoofData, RoofLead, RoofPack, RoofSale, Roofer } from "./roofs.ts";
import { addDays } from "./roofs.ts";
import { tierCounts } from "./roofs-records.ts";

const STREETS = ["Sample Oak Ln", "Example Bay Dr", "Placeholder Ct", "Demo Palm Ave"];

function leadsFor(packId: string, city: string, zip: string, n: number): RoofLead[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `${packId}-${i}`,
    packId,
    position: i,
    tier: i < n * 0.6 ? "Confirmed" : "Likely",
    address: `${100 + i * 7} ${STREETS[i % STREETS.length]}`,
    city,
    zip,
    owner: `Demo Owner ${i + 1}`,
    mailingAddress: null,
    yearBuilt: 1984 + (i % 20),
    roof: "Shingle",
    wear: i < n * 0.6 ? "4" : "3",
    lastPermit: i % 5 ? "None found" : "2003",
    shows: i % 2 ? "Dark streaks across the slopes" : "Patches and uneven color",
    graderNotes: null,
    ownerRecord: null,
    sqft: 1200 + i * 35,
    justValue: 210000 + i * 4000,
    checkFirst: i % 7 === 3 ? "Attached home: the HOA may manage the roof" : null,
    mapUrl: null,
    parcelId: `DEMO-${i}`,
  }));
}

const roofer = (r: Partial<Roofer> & Pick<Roofer, "id" | "county" | "company">): Roofer => ({
  state: "FL",
  contactName: null,
  office: "Sampleton",
  phone: null,
  email: null,
  website: null,
  license: "DEMO-0001",
  licenseStatus: "Active",
  since: "2009",
  rating: null,
  priority: 2,
  whyCall: null,
  buyingSignals: null,
  redFlags: null,
  research: null,
  status: "not_called",
  lastContact: null,
  nextOn: null,
  nextStep: null,
  notes: null,
  edited: [],
  importedAt: null,
  ...r,
});

export function roofsDemo(today = new Date().toISOString().slice(0, 10)): {
  data: RoofData;
  leads: RoofLead[];
} {
  const leads = [
    ...leadsFor("fl-sample-00001", "Sampleton", "00001", 24),
    ...leadsFor("fl-sample-00002", "Example Beach", "00002", 15),
    ...leadsFor("fl-demo-00003", "Demoville", "00003", 9),
    ...leadsFor("tx-mock-00004", "Mockville", "00004", 18),
  ];
  const pack = (p: Pick<RoofPack, "id" | "state" | "county" | "area" | "zip"> & Partial<RoofPack>): RoofPack => ({
    roofsGraded: 200,
    price: 200,
    exclusiveDays: 60,
    status: "ready",
    statusNote: null,
    notes: null,
    edited: [],
    importedAt: null,
    ...tierCounts(leads.filter((l) => l.packId === p.id).map((l) => l.tier)),
    ...p,
  });
  const sale: RoofSale = {
    id: "demo-sale-1",
    packId: "fl-sample-00002",
    rooferId: "demo-r4",
    buyer: "Fictional Roofing Co",
    price: 150,
    status: "paid",
    agreedOn: addDays(today, -2),
    paidOn: addDays(today, -1),
    deliveredOn: null,
    exclusiveUntil: addDays(today, 59),
    note: null,
  };
  return {
    leads,
    data: {
      demo: true,
      ready: true,
      packs: [
        pack({ id: "fl-sample-00001", state: "FL", county: "Sample", area: "Sampleton", zip: "00001" }),
        pack({ id: "fl-sample-00002", state: "FL", county: "Sample", area: "Example Beach", zip: "00002", price: 150 }),
        pack({
          id: "fl-demo-00003", state: "FL", county: "Demo", area: "Demoville", zip: "00003",
          status: "hold", statusNote: "Permit records show several of these roofs were replaced. Needs a re-check.",
        }),
        pack({ id: "tx-mock-00004", state: "TX", county: "Mock", area: "Mockville", zip: "00004", price: 180 }),
      ],
      roofers: [
        roofer({ id: "demo-r1", county: "Sample", company: "Placeholder Roofing LLC", phone: "(555) 555-0101", priority: 1, whyCall: "Based in the ZIP, licensed since 2009.", rating: "4.8, 60 reviews" }),
        roofer({ id: "demo-r2", county: "Sample", company: "Example Roof Pros", phone: "(555) 555-0102", status: "sample_sent", lastContact: new Date(today + "T15:00:00Z").toISOString(), nextOn: today, nextStep: "Ask which homes looked good" }),
        roofer({ id: "demo-r3", county: "Sample", company: "Mock & Sons Roofing", priority: 3, redFlags: "No phone found yet" }),
        roofer({ id: "demo-r4", county: "Sample", company: "Fictional Roofing Co", phone: "(555) 555-0104", status: "sold" }),
        roofer({ id: "demo-r5", county: "Demo", company: "Demoville Exteriors", phone: "(555) 555-0105" }),
        roofer({ id: "demo-r6", state: "TX", county: "Mock", company: "Mockville Roof & Gutter", phone: "(555) 555-0106", priority: 1, whyCall: "Advertises storm repair in Mockville." }),
      ],
      sales: [sale],
    },
  };
}
