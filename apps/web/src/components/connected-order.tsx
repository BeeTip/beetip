"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Check, CircleAlert, CreditCard, MapPin, MessageCircle, Package, ShoppingBag, Star, Truck } from "lucide-react";
import type { ConnectedOrder } from "@beetip/validation";
import { Button } from "./ui";
import { connectedOrderState } from "./connected-order-state";
import { ConnectedAmendments } from "./connected-amendments";
import { ConnectedPurchase } from "./connected-purchase";
import { ConnectedOrderCases } from "./connected-order-cases";
import { ConnectedOrderRating } from "./connected-order-rating";
import styles from "./connected-order.module.css";

export type OrderSection = "barang" | "batal" | "nilai";
type Props = { id: string; memberId: string; section?: OrderSection };

const steps = [{ label: "Bayar", icon: CreditCard }, { label: "Belanja", icon: ShoppingBag }, { label: "Antar", icon: Truck }, { label: "Selesai", icon: Check }];
const waiting = ["awaiting_payment", "booth_awaiting_payment", "awaiting_top_up"];
const closed = ["expired", "cancelled", "purchase_unavailable"];
const ready = ["funding_verified", "booth_ready", "purchasing"];
const bought = ["purchased", "purchase_partial"];
const titles = { barang: "Masalah barang", batal: "Pembatalan dan sengketa", nilai: "Beri penilaian" };
const money = new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 });
const deliveryTime = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta" });

function orderStep(state: string) {
  if (closed.includes(state)) return -1;
  if (state === "delivery_confirmed") return 3;
  if (state === "delivering" || bought.includes(state)) return 2;
  return ready.includes(state) ? 1 : 0;
}

function orderHint(order: ConnectedOrder) {
  if (order.cancellationPending) return "Pesanan dijeda selama pembatalan ditinjau.";
  if (order.itemChangePending) return order.role === "provider" ? "Belanja dilanjutkan setelah pelanggan meninjau perubahan barang." : "Jastiper melaporkan perubahan barang. Periksa untuk melanjutkan belanja.";
  if (order.state === "expired") return "Batas waktu pembayaran habis. Pesanan ini tidak lagi memakai kapasitas listing.";
  if (order.state === "cancelled") return "Pesanan ini telah dibatalkan.";
  if (order.state === "purchase_unavailable") return "Barang tidak tersedia. Tidak ada barang yang perlu diantar.";
  if (order.state === "delivery_confirmed") return "Barang sudah diterima. Kamu bisa memberi penilaian.";
  if (order.state === "delivering") return order.role === "provider" ? "Saat bertemu, minta pelanggan menunjukkan kode serah terima." : "Saat barang tiba, periksa barang dan tunjukkan kode serah terima.";
  if (bought.includes(order.state)) return order.role === "provider" ? "Barang siap dibawa ke titik serah terima." : "Jastiper akan segera mengantar barang ke titik serah terima.";
  if (ready.includes(order.state)) return order.role === "provider" ? "Catat barang yang berhasil dibeli. Hubungi pelanggan lewat chat jika perlu." : "Kamu bisa melihat barang yang sudah dicatat jastiper di sini.";
  if (order.state === "booth_awaiting_payment") return order.canSimulatePayment ? "Selesaikan pembayaran demo agar jastiper bisa mulai belanja." : "Pelanggan perlu menyelesaikan pembayaran demo sebelum kamu bisa belanja.";
  if (waiting.includes(order.state)) return "Pesanan sedang menunggu konfirmasi pembayaran.";
  return "Status terbaru akan muncul di halaman ini.";
}

export function ConnectedOrderDetail({ id, memberId, section }: Props) {
  return <ConnectedOrderContent key={`${memberId}:${id}`} id={id} memberId={memberId} section={section} />;
}

function ConnectedOrderContent({ id, memberId, section }: Props) {
  const router = useRouter();
  const [order, setOrder] = useState<ConnectedOrder | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [sync, setSync] = useState(0);
  const [paying, setPaying] = useState(false);
  const [paymentError, setPaymentError] = useState("");
  const previousState = useRef<string | undefined>(undefined);
  const paymentInFlight = useRef(false);
  const refresh = useCallback(() => setAttempt(value => value + 1), []);
  const orderPath = `/orders/${id}`;

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let stopPolling = false;
    const schedule = () => { timer = setTimeout(() => { if (!document.hidden) refresh(); }, 6000); };
    const timeout = setTimeout(() => {
      controller.abort();
      setError("Status belum dapat dimuat. Coba lagi.");
      schedule();
    }, 15000);
    void fetch(`/api/identity/orders?id=${encodeURIComponent(id)}`, { cache: "no-store", signal: controller.signal }).then(async response => {
      const data = await response.json();
      if (controller.signal.aborted) return;
      if (response.status === 401 || response.status === 403 || (response.ok && (data.memberId !== memberId || data.order?.id !== id))) {
        stopPolling = true;
        setOrder(null);
        setError(data.message ?? "Sesi berubah. Muat ulang halaman.");
        return;
      }
      if (!response.ok) throw new Error(data.message ?? "Pesanan belum dapat dimuat.");
      setOrder(data.order);
      setError("");
      setSync(value => value + 1);
    }).catch(failure => {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "Pesanan belum dapat dimuat.");
    }).finally(() => {
      clearTimeout(timeout);
      if (!controller.signal.aborted && !stopPolling) schedule();
    });
    return () => { controller.abort(); clearTimeout(timeout); clearTimeout(timer); };
  }, [id, memberId, attempt, refresh]);
  useEffect(() => {
    function onVisible() { if (!document.hidden) refresh(); }
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [refresh]);
  useEffect(() => {
    if (!order) return;
    const completedNow = previousState.current && previousState.current !== "delivery_confirmed" && order.state === "delivery_confirmed";
    previousState.current = order.state;
    if (completedNow && !section && order.role === "customer") router.push(`${orderPath}?bagian=nilai`);
  }, [order, orderPath, router, section]);

  async function simulatePayment() {
    if (paymentInFlight.current) return;
    paymentInFlight.current = true;
    setPaying(true);
    setPaymentError("");
    try {
      const response = await fetch("/api/identity/orders/demo-payment", {
        method: "POST", headers: { "Content-Type": "application/json", "X-Beetip-Member": memberId },
        body: JSON.stringify({ orderId: id }), signal: AbortSignal.timeout(15000),
      });
      const data = await response.json();
      if (!response.ok || data.ok !== true) {
        setPaymentError(data.message ?? "Pembayaran demo belum dapat dikonfirmasi. Coba lagi.");
      }
    } catch {
      setPaymentError("Koneksi terputus. Coba lagi jika status belum berubah.");
    } finally {
      paymentInFlight.current = false;
      setPaying(false);
      refresh();
    }
  }
  const back = <Link className="button button-secondary" href={section ? orderPath : `/account/orders${order?.role === "provider" ? "?sebagai=jastiper" : ""}`}>
    <ArrowLeft size={17} aria-hidden />{section ? "Detail pesanan" : "Pesanan"}
  </Link>;
  if (!order) return <div className={styles.detail}><div>{back}</div><div className="panel stack">
    {error ? <><p role="alert">{error}</p><Button variant="secondary" onClick={refresh}>Coba lagi</Button></> : <p role="status">Memuat pesanan...</p>}
  </div></div>;

  const { state, terms } = order;
  const stage = orderStep(state);
  const StageIcon = steps[stage]?.icon ?? CircleAlert;
  const canReportItem = order.role === "provider" && ready.includes(state) && !order.cancellationPending && order.editableItemIndices?.length !== 0;
  const showPurchase = !waiting.includes(state) && !["expired", "cancelled"].includes(state);
  const purchaseDone = bought.includes(state) || ["purchase_unavailable", "delivering", "delivery_confirmed"].includes(state);
  const itemChangeLabel = order.itemChangePending ? (order.role === "provider" ? "Lihat laporan barang" : "Tinjau perubahan barang") : "Laporkan masalah barang";

  if (section) return <div className={styles.detail}><div>{back}</div>
    <header className={styles.pageHeading}><h1>{titles[section]}</h1><p>{terms.title}</p></header>
    {error && <p className="warning-box" role="status">Status terakhir ditampilkan. Kami akan mencoba memuatnya lagi.</p>}
    {section === "barang" && <div className="panel"><ConnectedAmendments orderId={id} memberId={memberId} refreshKey={sync} editableItems={order.editableItemIndices ?? undefined}
      completed={purchaseDone || closed.includes(state) || Boolean(order.cancellationPending) || (!canReportItem && !order.itemChangePending)} onChange={refresh} /></div>}
    {section === "batal" && <ConnectedOrderCases orderId={id} memberId={memberId} boothDemo={order.boothDemo} refreshKey={sync} onChange={refresh} standalone />}
    {section === "nilai" && (state === "delivery_confirmed" ? <ConnectedOrderRating orderId={id} memberId={memberId} />
      : <p className="panel">Penilaian tersedia setelah barang diterima.</p>)}
  </div>;

  return <div className={styles.detail}>
    <div className={styles.detailNav}>{back}<Link className="button button-secondary" href={`/chat/${id}`}><MessageCircle size={17} aria-hidden /> Chat</Link></div>
    <header className={styles.tracking}>
      <div className={styles.trackingTitle}><span className={styles.statusIcon}><StageIcon size={24} aria-hidden /></span><div>
        <h1>{terms.title}</h1><p>{order.counterpartName && `${order.role === "provider" ? "Pelanggan" : "Jastiper"}: ${order.counterpartName} · `}#{id.slice(0, 8).toUpperCase()}</p>
      </div></div>
      <div className={styles.status} role="status"><strong>{connectedOrderState(state)}</strong><p>{orderHint(order)}</p></div>
      {stage >= 0 && <ol className={styles.steps} aria-label="Tahapan pesanan">
        {steps.map(({ label, icon: Icon }, index) => <li key={label} data-stage={index < stage ? "done" : index === stage ? "current" : "next"} aria-current={index === stage ? "step" : undefined}>
          <span>{index < stage ? <Check size={16} aria-hidden /> : <Icon size={16} aria-hidden />}</span>{label}
        </li>)}
      </ol>}
    </header>
    {error && <p className="warning-box" role="status">Status terakhir ditampilkan. Kami akan mencoba memuatnya lagi.</p>}
    <div className={styles.detailGrid}>
      <div className="stack">
        {order.cancellationPending && <Link className="button button-secondary" href={`${orderPath}?bagian=batal`}>Lihat pembatalan</Link>}
        {order.itemChangePending && <Link className={`button ${order.role === "provider" ? "button-secondary" : "button-primary"}`} href={`${orderPath}?bagian=barang`}><CircleAlert size={17} aria-hidden />{itemChangeLabel}</Link>}
        {!order.cancellationPending && state === "booth_awaiting_payment" && order.canSimulatePayment && <section className="panel stack">
          <div className={styles.headingRow}><CreditCard size={21} aria-hidden /><h2>Pembayaran demo</h2></div>
          <p>Total simulasi <strong>{money.format(terms.budget + terms.fee)}</strong>. Tidak ada dana yang ditransfer.</p>
          <Button disabled={paying} onClick={simulatePayment}>{paying ? "Mengonfirmasi..." : "Simulasikan pembayaran"}</Button>
          {paymentError && <p role="alert">{paymentError}</p>}
        </section>}
        {state === "delivery_confirmed" && <Link className="button button-primary" href={`${orderPath}?bagian=nilai`}><Star size={17} aria-hidden />Beri penilaian</Link>}
        {showPurchase && <ConnectedPurchase orderId={id} memberId={memberId} refreshKey={sync} orderState={state} demo={order.boothDemo}
          closed={Boolean(order.cancellationPending || order.itemChangePending)} onChange={refresh}
          itemIssueHref={canReportItem && !order.itemChangePending ? `${orderPath}?bagian=barang` : undefined} />}
        {!order.cancellationPending && (order.hasCase || order.boothDemo && !closed.includes(state)) && <div className={styles.caseLink}>
          <Link className="button button-secondary" href={`${orderPath}?bagian=batal`}>{order.hasCase ? "Lihat riwayat penanganan" : state === "delivery_confirmed" ? "Laporkan masalah pesanan" : "Ajukan pembatalan"}</Link>
        </div>}
      </div>
      <aside className="stack" aria-label="Rincian pesanan">
        <section className="panel stack">
          <div className={styles.headingRow}><Package size={21} aria-hidden /><h2>{showPurchase ? "Biaya pesanan" : "Rincian barang"}</h2></div>
          {!showPurchase && terms.items.length === 0 && <p>Tidak ada barang yang perlu dibeli.</p>}
          {!showPurchase && <ul className={styles.itemSummary}>{terms.items.map((item, index) => <li key={index}>
            <span className={styles.quantity}>{item.quantity}×</span><div><strong>{item.name}</strong>{item.specification && <p>{item.specification}</p>}</div>
            <span>{money.format(item.unitBudget * item.quantity)}</span>
          </li>)}</ul>}
          <dl className={styles.costs}><div><dt>Batas belanja</dt><dd>{money.format(terms.budget)}</dd></div>
            <div><dt>Ongkos jastip</dt><dd>{money.format(terms.fee)}</dd></div>
          </dl>
        </section>
        <section className="panel stack">
          <div className={styles.headingRow}><MapPin size={21} aria-hidden /><h2>Titik serah terima</h2></div>
          <strong>{terms.destination}</strong>
          <p>{deliveryTime.formatRange(new Date(terms.start), new Date(terms.end))} WIB</p>
        </section>
      </aside>
    </div>
  </div>;
}
