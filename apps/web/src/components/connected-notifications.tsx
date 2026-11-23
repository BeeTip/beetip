"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Bell, Check, ChevronRight, CircleAlert, MessageCircle, Package, ShieldCheck } from "lucide-react";
import { notificationRegistry, type InboxNotification } from "@beetip/validation";
import { Button } from "./ui";
import styles from "./communication.module.css";

type Cursor = { before: string; beforeId: string };
const dateLabel = new Intl.DateTimeFormat("id-ID", { timeZone: "Asia/Jakarta", weekday: "long", day: "numeric", month: "long" });
const dateKey = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta", year: "numeric", month: "2-digit", day: "2-digit" });
const clock = new Intl.DateTimeFormat("id-ID", { timeZone: "Asia/Jakarta", hour: "2-digit", minute: "2-digit" });

function category(event: InboxNotification["event_type"]) {
  if (event === "order_message" || event === "support_message") return { label: "Chat", Icon: MessageCircle, tone: "green" };
  if (event === "affiliation_decided" || event === "staff_role_changed" || event === "listing_moderated") return { label: "Akun", Icon: ShieldCheck, tone: "green" };
  if (event.startsWith("support_") || event.startsWith("dispute_") || event === "amendment_action" || event === "order_case_activity") return { label: "Perlu perhatian", Icon: CircleAlert, tone: "amber" };
  return { label: "Pesanan", Icon: Package, tone: "amber" };
}

export function ConnectedNotifications({ memberId }: { memberId: string }) {
  const [items, setItems] = useState<InboxNotification[]>([]);
  const [unread, setUnread] = useState(0);
  const [next, setNext] = useState<Cursor | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const generation = useRef(0);
  const locked = useRef(false);
  const paginated = useRef(false);
  const epoch = useRef(0);
  const invalidate = useCallback(() => {
    epoch.current++;
    generation.current++;
    controller.current?.abort();
    controller.current = null;
  }, []);
  const clear = useCallback(() => { invalidate(); paginated.current = false; setItems([]); setUnread(0); setNext(null); setLoading(false); }, [invalidate]);
  const load = useCallback(async (cursor?: Cursor) => {
    controller.current?.abort();
    const request = new AbortController();
    controller.current = request;
    const current = ++generation.current;
    setLoading(true);
    try {
      const response = await fetch(`/api/identity/notifications?${new URLSearchParams(cursor ?? {})}`, { cache: "no-store", signal: request.signal });
      const result = await response.json();
      if (request.signal.aborted || current !== generation.current) return;
      if (response.status === 401 || response.status === 403 || (response.ok && result.memberId !== memberId)) {
        clear(); setError("Sesi berubah. Muat ulang halaman."); return;
      }
      if (!response.ok) throw new Error(result.message ?? "Notifikasi belum dapat dimuat.");
      const incoming = result.items as InboxNotification[];
      if (cursor) paginated.current = true;
      setItems(previous => {
        const newIds = new Set(incoming.map(row => row.id));
        if (cursor) return [...previous, ...incoming.filter(row => !previous.some(item => item.id === row.id))];
        if (!paginated.current) return incoming;
        return [...incoming, ...previous.filter(row => !newIds.has(row.id))];
      });
      setUnread(result.unread);
      if (cursor || !paginated.current) setNext(result.next);
      setError("");
    } catch (cause) { if (!request.signal.aborted) setError(cause instanceof Error ? cause.message : "Gagal memuat notifikasi."); }
    finally { if (current === generation.current) { setLoading(false); controller.current = null; } }
  }, [memberId, clear]);
  useEffect(() => {
    const initial = setTimeout(() => void load(), 0);
    function refresh() { if (document.visibilityState === "visible" && !locked.current && !controller.current) void load(); }
    function changed(event: StorageEvent) { if (event.key === "beetip-auth-change") { clear(); setError("Sesi berubah. Muat ulang halaman."); } }
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("storage", changed);
    const timer = setInterval(refresh, 15000);
    return () => { clearTimeout(initial); clearInterval(timer); invalidate(); window.removeEventListener("focus", refresh); document.removeEventListener("visibilitychange", refresh); window.removeEventListener("storage", changed); };
  }, [load, clear, invalidate]);

  async function action(item: InboxNotification, navigate: boolean) {
    if (locked.current) return;
    locked.current = true;
    setBusy(item.id);
    setError("");
    const current = epoch.current;
    try {
      let target: string | undefined;
      if (navigate) {
        const response = await fetch(`/api/identity/notifications/${item.id}/target`, { cache: "no-store" });
        const result = await response.json();
        if (current !== epoch.current) return;
        if (!response.ok) {
          if (response.status === 401) clear();
          throw new Error(result.message ?? "Notifikasi sudah tidak tersedia.");
        }
        target = result.target;
      }
      if (!item.read_at) {
        const response = await fetch("/api/identity/notifications", { method: "POST", headers: { "Content-Type": "application/json", "X-Beetip-Member": memberId }, body: JSON.stringify({ action: "read", id: item.id }) });
        if (current !== epoch.current) return;
        if (!response.ok) {
          if (response.status === 401) clear();
          throw new Error((await response.json()).message ?? "Notifikasi belum dapat ditandai.");
        }
        const readAt = new Date().toISOString();
        setItems(previous => previous.map(row => row.id === item.id ? { ...row, read_at: readAt } : row));
        setUnread(previous => Math.max(0, previous - 1));
        window.dispatchEvent(new Event("beetip-notifications-changed"));
      }
      if (target) window.location.assign(target);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Tujuan tidak tersedia."); }
    finally { locked.current = false; setBusy(null); }
  }

  const visible = unreadOnly ? items.filter(item => !item.read_at) : items;
  const today = dateKey.format(new Date());
  const groups = new Map<string, InboxNotification[]>();
  for (const item of visible) {
    const key = dateKey.format(new Date(item.created_at));
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return <section className={styles.inbox} aria-labelledby="notifications-title">
    <header className={styles.titleBar}>
      <div className={styles.titleIcon}><Bell size={24} aria-hidden="true" /></div>
      <div><h1 id="notifications-title">Notifikasi</h1><p>Update titipan dan aktivitas akunmu</p></div>
    </header>
    <div className={styles.filters} aria-label="Filter notifikasi">
      <Button variant={unreadOnly ? "ghost" : "secondary"} aria-pressed={!unreadOnly} onClick={() => setUnreadOnly(false)}>Semua</Button>
      <Button variant={unreadOnly ? "secondary" : "ghost"} aria-pressed={unreadOnly} onClick={() => setUnreadOnly(true)}>Belum dibaca {unread > 0 && <span className={styles.counter} role="status">{unread > 99 ? "99+" : unread}</span>}</Button>
    </div>
    {error && <div className={styles.error} role="alert"><p>{error}</p><Button variant="secondary" onClick={() => void load()}>Coba lagi</Button></div>}
    {loading && items.length === 0 && <p className={styles.empty} role="status">Memuat notifikasi...</p>}
    {!loading && !error && visible.length === 0 && <div className={styles.empty}>
      <Bell size={32} aria-hidden="true" />
      <h2>{unreadOnly ? "Tidak ada notifikasi baru di halaman ini" : "Belum ada notifikasi"}</h2>
      {!unreadOnly && <p>Update baru akan muncul di sini.</p>}
    </div>}
    {[...groups].map(([key, rows]) => <section className={styles.notificationGroup} key={key} aria-label={dateLabel.format(new Date(rows[0].created_at))}>
      <h2>{key === today ? "Hari ini" : dateLabel.format(new Date(rows[0].created_at))}</h2>
      <ul className={styles.rows}>{rows.map(item => {
        const { label, Icon, tone } = category(item.event_type);
        const title = notificationRegistry[item.event_type].title;
        return <li key={item.id} className={styles.notificationRow} data-unread={!item.read_at}>
          <button type="button" className={styles.notificationMain} disabled={busy !== null} onClick={() => void action(item, true)}>
            <span className={styles.eventIcon} data-tone={tone}><Icon size={20} aria-hidden="true" /></span>
            <span className={styles.rowCopy}><span className={styles.category}>{label}</span><strong>{title}</strong>
              <time dateTime={item.created_at}>{clock.format(new Date(item.created_at))} WIB</time>
            </span>
            {!item.read_at && <span className={styles.unreadDot}><span className={styles.screenReader}>Belum dibaca</span></span>}
            <ChevronRight size={17} aria-hidden="true" />
            {busy === item.id && <span className={styles.screenReader} role="status">Memproses</span>}
          </button>
          {!item.read_at && <Button variant="ghost" className={styles.iconButton} disabled={busy !== null} onClick={() => void action(item, false)} aria-label={`Tandai dibaca: ${title}`}><Check size={18} aria-hidden="true" /></Button>}
        </li>;
      })}</ul>
    </section>)}
    {next && <Button variant="secondary" disabled={loading || busy !== null} onClick={() => void load(next)}>{loading ? "Memuat..." : "Lihat lebih banyak"}</Button>}
  </section>;
}
