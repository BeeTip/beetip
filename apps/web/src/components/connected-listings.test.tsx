// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { ConnectedListingDetail, ConnectedListingForm } from "./connected-listings";

vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));

it("gives shoppers the next step from a connected listing", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({
      ok: true,
      listings: [{
        id: "listing", title: "Titip makan siang", type: "trip", category: "Makanan",
        shop: "Kantin", area: "Kampus", items: [{ name: "Nasi ayam", quantity: 1, specification: "", unitBudget: 20000 }], budget: 20000, fee: 5000, version: 1,
        start: "2026-11-19T03:00:00Z", end: "2026-11-19T04:00:00Z",
        cutoff: "2026-11-19T02:00:00Z", capacity: 2, spendingCapacity: 100000,
      }],
    }),
  }));

  try {
    await act(async () => root.render(<ConnectedListingDetail id="listing" />));

    const orderLink = Array.from(host.querySelectorAll("a")).find(link => link.textContent === "Pesan titipan");
    expect(orderLink?.getAttribute("href")).toBe("/login?next=%2Flistings%2Flisting");
    expect(host.textContent).toContain("Nasi ayam");
    expect(host.textContent).toContain("Rincian biaya");
    expect(host.textContent).toContain("Alamat lengkap dibagikan kepada peserta setelah pesanan dibuat.");
    expect(host.textContent).not.toContain("Pembayaran belum tersedia");
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
    host.remove();
  }
});

it("opens an existing listing with an old negotiable fee in the fixed-fee editor", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({
      ok: true,
      listings: [{
        id: "listing", version: 1, title: "Titip makan siang", type: "trip", category: "Makanan",
        shop: "Kantin", area: "Kampus", destination: "Lobi", budget: 20000, fee: 5000, bound: 4000, negotiable: true,
        items: [{ name: "Nasi ayam", quantity: 1, specification: "", unitBudget: 20000 }],
        start: "2027-11-19T03:00:00Z", end: "2027-11-19T04:00:00Z", cutoff: "2027-11-19T02:00:00Z",
        capacity: 2, spendingCapacity: 100000, status: "active", moderated: false,
      }],
    }),
  }));
  try {
    await act(async () => root.render(<ConnectedListingForm editId="listing" memberId="member" />));
    expect(host.querySelector("form")).toBeTruthy();
    expect(host.textContent).toContain("Ongkos jasa tetap");
    expect(host.querySelector("[role=alert]")).toBeNull();
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
    host.remove();
  }
});
