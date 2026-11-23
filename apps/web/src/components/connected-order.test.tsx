// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ConnectedOrderDetail } from "./connected-order";
import { connectedOrderState } from "./connected-order-state";

vi.mock("./connected-amendments", () => ({ ConnectedAmendments: () => null }));
vi.mock("./connected-purchase", () => ({ ConnectedPurchase: () => null }));
const push = vi.fn();
const router = { push };
vi.mock("next/navigation", () => ({ useRouter: () => router }));

let root: Root;
let host: HTMLDivElement;
const order = { id: "order", state: "awaiting_payment", reservationUntil: "2000-01-01T00:00:00Z", terms: { title: "Pesanan uji", items: [], budget: 20000, fee: 5000, destination: "Kampus", start: "2026-11-19T00:00:00Z", end: "2026-11-19T01:00:00Z" } };
const response = (state: string) => ({ ok: true, json: async () => ({ memberId: "member", order: { ...order, state } }) });
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  push.mockClear();
  vi.useFakeTimers(); host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); });

it("uses server state even with an old deadline and refreshes expiry without a browser decision", async () => {
  let orderReads = 0;
  const fetch = vi.fn((url: string, options: RequestInit) => {
    expect(options.cache).toBe("no-store");
    return Promise.resolve(url.includes("/order-cases")
      ? { ok: true, json: async () => ({ memberId: "member", orderId: "order", data: null }) }
      : response(orderReads++ === 0 ? "awaiting_payment" : "expired"));
  });
  vi.stubGlobal("fetch", fetch);
  await act(async () => root.render(<ConnectedOrderDetail id="order" memberId="member" />));
  expect(host.textContent).toContain("Menunggu pembayaran");
  await act(async () => vi.advanceTimersByTimeAsync(6000));
  expect(host.textContent).toContain("Reservasi kedaluwarsa");
  expect(host.textContent).toContain("tidak lagi memakai kapasitas");
  expect(orderReads).toBe(2);
});
it("retries a failed status read without a mutation", async () => {
  const fetch = vi.fn().mockRejectedValueOnce(new Error("Jaringan terputus")).mockResolvedValueOnce(response("expired"));
  vi.stubGlobal("fetch", fetch);
  await act(async () => root.render(<ConnectedOrderDetail id="order" memberId="member" />));
  expect(host.querySelector('[role="alert"]')!.textContent).toContain("Jaringan terputus");
  await act(async () => host.querySelector<HTMLButtonElement>("button")!.click());
  expect(host.textContent).toContain("Reservasi kedaluwarsa");
  expect(fetch.mock.calls.every(call => call[1].method === undefined)).toBe(true);
});

it("confirms demo payment with one action and recovers after an interrupted request", async () => {
  let paid = false;
  let attempts = 0;
  const fetch = vi.fn(async (url: string, options: RequestInit) => {
    if (options.method === "POST") {
      expect(url).toBe("/api/identity/orders/demo-payment");
      expect(options.headers).toMatchObject({ "X-Beetip-Member": "member" });
      expect(JSON.parse(String(options.body))).toEqual({ orderId: "order" });
      if (++attempts === 1) throw new Error("Connection lost");
      paid = true;
      return { ok: true, json: async () => ({ ok: true }) };
    }
    if (url.includes("/order-cases")) return { ok: true, json: async () => ({ memberId: "member", orderId: "order", data: null }) };
    return { ok: true, json: async () => ({ memberId: "member", order: {
      ...order, boothDemo: true, canSimulatePayment: !paid, state: paid ? "booth_ready" : "booth_awaiting_payment",
    } }) };
  });
  vi.stubGlobal("fetch", fetch);
  await act(async () => root.render(<ConnectedOrderDetail id="order" memberId="member" />));
  const pay = () => [...host.querySelectorAll("button")].find(button => button.textContent === "Simulasikan pembayaran");
  expect(pay()).toBeDefined();
  expect(host.textContent).toContain("Tidak ada dana yang ditransfer.");
  await act(async () => pay()!.click());
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("Coba lagi");
  await act(async () => pay()!.click());
  expect(host.textContent).toContain("Siap belanja demo");
  expect(pay()).toBeUndefined();
});
it("times out a stalled read and cleans up its timers", async () => {
  const fetch = vi.fn().mockImplementation(() => new Promise(() => {})); vi.stubGlobal("fetch", fetch);
  await act(async () => root.render(<ConnectedOrderDetail id="order" memberId="member" />));
  await act(async () => vi.advanceTimersByTimeAsync(15000));
  expect(host.textContent).toContain("Coba lagi");
  expect(fetch.mock.calls[0][1].signal.aborted).toBe(true);
});
it("rejects a mismatched account response and labels unknown states honestly", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response("expired")));
  await act(async () => root.render(<ConnectedOrderDetail id="order" memberId="other" />));
  expect(host.textContent).toContain("Sesi berubah"); expect(host.textContent).not.toContain("Pesanan uji");
  expect(connectedOrderState("future_state")).toBe("Status belum tersedia");
  expect(connectedOrderState("funding_verified")).toBe("Dana telah diverifikasi");
});

it("opens cancellation from a connected demo order without showing a financial hold", async () => {
  const allocation = { purchase: 0, fee: 5000, refund: 20000 };
  const empty = { purchase: 0, fee: 0, refund: 0 };
  let opened = false;
  const fetch = vi.fn(async (url: string, options: RequestInit) => {
    if (url.includes("/orders?")) return { ok: true, json: async () => ({ memberId: "member", order: {
      ...order, boothDemo: true, state: "booth_ready",
    } }) };
    if (options.method === "POST") {
      expect(options.headers).toMatchObject({ "X-Beetip-Member": "member" });
      expect(JSON.parse(String(options.body))).toMatchObject({
        orderId: "order", action: "open", payload: { kind: "cancellation", reason: "Barang tidak diperlukan" },
      });
      opened = true;
      return { ok: true, json: async () => ({ ok: true }) };
    }
    return { ok: true, json: async () => ({ memberId: "member", orderId: "order", storageAvailable: true, data: {
      verified: 25000, held: opened ? allocation : empty, allocation, unheld: opened ? empty : allocation,
      access: "member", canCancel: !opened, canDispute: false, items: [],
      case: opened ? { id: "case", kind: "cancellation", state: "open", reason: "Barang tidak diperlukan", evidence: [], proposal: null } : null,
    } }) };
  });
  vi.stubGlobal("fetch", fetch);
  await act(async () => root.render(<ConnectedOrderDetail id="order" memberId="member" />));
  expect(host.querySelector('a[href="/orders/order?bagian=batal"]')).not.toBeNull();
  expect(host.querySelector("form")).toBeNull();
  await act(async () => root.render(<ConnectedOrderDetail id="order" memberId="member" section="batal" />));
  const button = [...host.querySelectorAll("button")].find(element => element.textContent === "Ajukan pembatalan");
  expect(button).toBeDefined();
  const form = button!.closest("form")!;
  form.querySelector("textarea")!.value = "Barang tidak diperlukan";
  await act(async () => form.requestSubmit());
  expect(host.textContent).toContain("Pembatalan sedang ditinjau");
  expect(host.textContent).not.toContain("Dana ditahan");
  expect([...host.querySelectorAll("button")].some(element => element.textContent === "Ajukan pembatalan")).toBe(false);
});

it("opens private ratings and disputes on their own screens after demo handover", async () => {
  const empty = { purchase: 0, fee: 0, refund: 0 };
  const fetch = vi.fn(async (url: string) => {
    if (url.includes("/order-ratings")) return { ok: true, json: async () => ({ memberId: "member", rating: { score: 5, feedback: "Rapi" } }) };
    if (url.includes("/order-cases")) return { ok: true, json: async () => ({ memberId: "member", orderId: "order", storageAvailable: true, data: {
      boothDemo: true, verified: 0, held: empty, allocation: empty, unheld: empty,
      access: "member", canCancel: false, canDispute: true, items: [], case: null,
    } }) };
    return { ok: true, json: async () => ({ memberId: "member", order: { ...order, state: "delivery_confirmed", boothDemo: true } }) };
  });
  vi.stubGlobal("fetch", fetch);
  await act(async () => root.render(<ConnectedOrderDetail id="order" memberId="member" />));
  expect(host.querySelector('a[href="/orders/order?bagian=nilai"]')).not.toBeNull();
  expect(host.querySelector('a[href="/orders/order?bagian=batal"]')).not.toBeNull();
  expect(fetch.mock.calls.some(([url]) => url.includes("/order-ratings") || url.includes("/order-cases"))).toBe(false);
  await act(async () => root.render(<ConnectedOrderDetail id="order" memberId="member" section="nilai" />));
  await act(async () => vi.advanceTimersByTimeAsync(0));
  expect(host.textContent).toContain("Penilaian terkirim: 5 dari 5.");
  expect(host.textContent).not.toContain("Ajukan sengketa");
  await act(async () => root.render(<ConnectedOrderDetail id="order" memberId="member" section="batal" />));
  expect(host.textContent).toContain("Ajukan sengketa");
  expect(host.querySelector('input[type="file"]')).not.toBeNull();
  expect(host.querySelector('input[name="amount"]')).toBeNull();
  expect(fetch.mock.calls.some(([url]) => url.includes("/funding"))).toBe(false);
});

it.each(["customer", "provider"])("auto-routes the customer alone after handover (%s)", async role => {
  let reads = 0;
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ memberId: "member", order: {
    ...order, role, state: reads++ === 0 ? "delivering" : "delivery_confirmed",
  } }) })));
  await act(async () => root.render(<ConnectedOrderDetail id="order" memberId="member" />));
  expect(host.querySelector('a[href="/orders/order?bagian=nilai"]')).toBeNull();
  await act(async () => vi.advanceTimersByTimeAsync(6000));
  expect(host.querySelector('a[href="/orders/order?bagian=nilai"]')).not.toBeNull();
  if (role === "customer") expect(push).toHaveBeenCalledWith("/orders/order?bagian=nilai");
  else expect(push).not.toHaveBeenCalled();
});

it("keeps legacy case evidence readable without new case or financial actions", async () => {
  const allocation = { purchase: 0, fee: 5000, refund: 20000 };
  const fetch = vi.fn(async (url: string) => {
    if (!url.includes("/order-cases")) return response("funding_verified");
    return { ok: true, json: async () => ({ memberId: "member", orderId: "order", storageAvailable: true, data: {
      boothDemo: false, verified: 25000, held: allocation, allocation, unheld: allocation,
      access: "reviewer", canCancel: false, canDispute: false, items: [],
      case: { id: "case", kind: "dispute", state: "open", reason: "Riwayat sengketa", itemIndex: null,
        evidence: [{ id: "proof", note: "Catatan lama" }],
        proposal: { id: "proposal", status: "pending", allocation, outcome: "resolve", reason: "Usulan lama", canReview: true },
      },
    } }) };
  });
  vi.stubGlobal("fetch", fetch);
  await act(async () => root.render(<ConnectedOrderDetail id="order" memberId="member" section="batal" />));
  expect(host.querySelector('a[href="/api/identity/order-cases/evidence?order=order&key=proof"]')).not.toBeNull();
  expect(host.querySelector('a[href="/support?orderId=order"]')).toBeNull();
  expect(host.textContent).toContain("Usulan lama");
  expect(host.querySelector('section[aria-label="Pembatalan dan sengketa"] form')).toBeNull();
});
