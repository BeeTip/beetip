"use client";

import Link from "next/link";
import { createBrowserClient } from "@supabase/ssr";
import { ArrowLeft, ArrowDown, Check, ChevronUp, MessageCircle, SendHorizontal } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { mergeChat, type ChatMessage, type ChatPage } from "@beetip/validation";
import { Button } from "./ui";
import styles from "./communication.module.css";

type Attempt = { id: string; body: string; status: "sending" | "failed"; error?: string };
type Runtime = { refresh: () => void; older: () => void; send: (attempt: Attempt) => void; read: (sequence: number) => void };
const time = new Intl.DateTimeFormat("id-ID", { timeZone: "Asia/Jakarta", hour: "2-digit", minute: "2-digit" });
const day = new Intl.DateTimeFormat("id-ID", { timeZone: "Asia/Jakarta", day: "numeric", month: "long", year: "numeric" });

export function ConnectedChat({ orderId, memberId, partnerName, orderTitle }: { orderId: string; memberId: string; partnerName: string; orderTitle: string }) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [attempts, setAttempts] = useState<Attempt[]>([]);
  const [draft, setDraft] = useState("");
  const [page, setPage] = useState<ChatPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [denied, setDenied] = useState(false);
  const [atLatest, setAtLatest] = useState(true);
  const runtime = useRef<Runtime | null>(null);
  const thread = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const olderAnchor = useRef<{ height: number; top: number } | null>(null);
  useEffect(() => {
    let disposed = false;
    let blocked = false;
    let busy = false;
    let dirty = false;
    let after: number | null = null;
    let older: number | null = null;
    let marked = 0;
    let reading = false;
    const sending = new Set<string>();
    const unconfirmed = new Map<string, string>();
    const controllers = new Set<AbortController>();
    const client = createBrowserClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!);
    const channel = client.channel(`member:${memberId}`, { config: { private: true } });
    function clear() {
      if (disposed || blocked) return;
      blocked = true;
      controllers.forEach(controller => controller.abort());
      void client.removeChannel(channel);
      setMessages([]); setAttempts([]); setDraft(""); setPage(null); setError(""); setDenied(true);
    }
    async function request(params?: string, body?: object) {
      const controller = new AbortController();
      controllers.add(controller);
      const timeout = setTimeout(() => controller.abort(), 15000);
      try {
        const response = await fetch(`/api/identity/chat${body ? "" : `?order=${orderId}${params ?? ""}`}`, {
          cache: "no-store", signal: controller.signal,
          ...(body ? { method: "POST", headers: { "Content-Type": "application/json", "X-Beetip-Member": memberId }, body: JSON.stringify({ ...body, order: orderId }) } : {}),
        });
        const data = await response.json();
        if (disposed || blocked) throw new Error("Sesi berubah.");
        if (response.status === 401 || response.status === 403 || (data.ok && data.memberId !== memberId)) { clear(); throw new Error("Akses percakapan berakhir."); }
        if (!response.ok || !data.ok) throw new Error(data.message ?? "Permintaan gagal. Coba lagi.");
        return data;
      } finally { clearTimeout(timeout); controllers.delete(controller); }
    }
    function merge(rows: ChatMessage[]) {
      setMessages(previous => mergeChat(previous, rows));
      setAttempts(previous => previous.filter(attempt => !rows.some(row => row.senderId === memberId && row.clientId === attempt.id)));
      for (const row of rows) {
        if (row.senderId !== memberId || unconfirmed.get(row.clientId) !== row.body) continue;
        unconfirmed.delete(row.clientId);
        setDraft(previous => previous.trim() === row.body ? "" : previous);
      }
    }
    async function refresh() {
      if (disposed || blocked || document.visibilityState !== "visible") return;
      dirty = true;
      if (busy) return;
      busy = true;
      setLoading(true);
      try {
        do {
          dirty = false;
          const initial = after === null;
          const data = await request(initial ? "" : `&after=${after}`);
          if (disposed || blocked) return;
          const result = data.page as ChatPage;
          if (!Array.isArray(result.messages) || !Number.isSafeInteger(result.highWater) || !Number.isSafeInteger(result.after)) throw new Error("Balasan belum dapat dipastikan. Coba lagi.");
          merge(result.messages);
          after = initial ? result.highWater : result.after;
          if (initial) older = result.older;
          setPage({ ...result, older }); setError("");
          if (result.hasMore) dirty = true;
        } while (dirty && !disposed && !blocked);
      } catch (cause) { if (!disposed && !blocked) setError(cause instanceof Error ? cause.message : "Gagal memuat pesan."); }
      finally { busy = false; if (!disposed && !blocked) setLoading(false); }
    }
    async function loadOlder() {
      if (older === null || busy || blocked || disposed) return;
      busy = true; setLoading(true);
      try {
        const data = await request(`&before=${older}`);
        if (disposed || blocked) return;
        const result = data.page as ChatPage;
        const viewport = thread.current;
        if (viewport) olderAnchor.current = { height: viewport.scrollHeight, top: viewport.scrollTop };
        merge(result.messages); older = result.older; setPage(previous => previous && { ...previous, older }); setError("");
      } catch { if (!disposed && !blocked) setError("Pesan lama gagal dimuat. Coba lagi."); }
      finally { busy = false; if (!disposed && !blocked) { setLoading(false); if (dirty) void refresh(); } }
    }
    async function send(attempt: Attempt) {
      if (disposed || blocked || sending.has(attempt.id)) return;
      sending.add(attempt.id);
      unconfirmed.set(attempt.id, attempt.body);
      setAttempts(previous => [...previous.filter(row => row.id !== attempt.id), { ...attempt, status: "sending" }]);
      try {
        const data = await request(undefined, { action: "send", clientId: attempt.id, body: attempt.body });
        if (disposed || blocked) return;
        const row = data.message as ChatMessage;
        if (!row?.id || row.clientId !== attempt.id || row.senderId !== memberId || row.body !== attempt.body || !Number.isSafeInteger(row.sequence)) throw new Error("Hasil belum dapat dipastikan. Coba lagi dengan pesan yang sama.");
        merge([row]);
        void refresh();
      } catch (cause) {
        if (!disposed && !blocked) setAttempts(previous => previous.map(row => row.id === attempt.id ? { ...row, status: "failed", error: cause instanceof Error ? cause.message : "Hasil belum diketahui. Coba lagi." } : row));
      } finally { sending.delete(attempt.id); }
    }
    async function read(sequence: number) {
      if (disposed || blocked || document.visibilityState !== "visible" || reading || sequence <= marked) return;
      reading = true;
      try {
        await request(undefined, { action: "read", sequence });
        marked = sequence;
        setPage(previous => previous && { ...previous, readSequence: Math.max(previous.readSequence, sequence) });
      } catch { /* Refresh retries the read after a temporary connection error. */ }
      finally { reading = false; }
    }
    runtime.current = { refresh: () => void refresh(), older: () => void loadOlder(), send: attempt => void send(attempt), read: sequence => void read(sequence) };
    const auth = client.auth.onAuthStateChange((_event, session) => { if (session?.user.id !== memberId) clear(); });
    void client.realtime.setAuth().then(() => {
      if (disposed || blocked) return;
      channel.on("broadcast", { event: "refresh" }, () => void refresh()).subscribe(status => {
        if (status === "SUBSCRIBED" || status === "CHANNEL_ERROR" || status === "TIMED_OUT") void refresh();
      });
    }).catch(() => void refresh());
    void refresh();
    const poll = setInterval(() => void refresh(), 10000);
    function changed(event: StorageEvent) { if (event.key === "beetip-auth-change") clear(); }
    function visible() { void refresh(); }
    window.addEventListener("storage", changed); window.addEventListener("online", visible);
    window.addEventListener("focus", visible);
    document.addEventListener("visibilitychange", visible);
    return () => {
      disposed = true; runtime.current = null; controllers.forEach(controller => controller.abort());
      clearInterval(poll); auth.data.subscription.unsubscribe(); void client.removeChannel(channel);
      window.removeEventListener("storage", changed); window.removeEventListener("online", visible); document.removeEventListener("visibilitychange", visible);
      window.removeEventListener("focus", visible);
    };
  }, [orderId, memberId]);

  useLayoutEffect(() => {
    const viewport = thread.current;
    if (!viewport) return;
    const anchor = olderAnchor.current;
    if (anchor) {
      viewport.scrollTop = anchor.top + viewport.scrollHeight - anchor.height;
      olderAnchor.current = null;
    } else if (pinned.current) viewport.scrollTop = viewport.scrollHeight;
  }, [messages, attempts]);

  useEffect(() => {
    const newest = messages.at(-1)?.sequence;
    if (!page || !newest || newest <= page.readSequence || !atLatest) return;
    const frame = requestAnimationFrame(() => { if (pinned.current) runtime.current?.read(newest); });
    return () => cancelAnimationFrame(frame);
  }, [messages, page, atLatest]);

  function goToLatest() {
    pinned.current = true;
    setAtLatest(true);
    if (thread.current) thread.current.scrollTop = thread.current.scrollHeight;
  }

  function sendDraft() {
    const body = draft.trim();
    if (!page || page.closed || !body) return;
    const existing = attempts.find(row => row.body === body);
    if (existing?.status === "sending") return;
    goToLatest();
    runtime.current?.send(existing ?? { id: crypto.randomUUID(), body, status: "sending" });
  }

  if (denied) return <section className="panel stack"><h1>Percakapan tidak tersedia</h1><p>Sesi atau akses akun berubah.</p><Button asChild variant="secondary"><Link href="/chat">Kembali ke chat</Link></Button></section>;
  return <section className={styles.conversation} aria-labelledby="conversation-title">
    <header className={styles.chatHeader}>
      <Button variant="secondary" asChild className={styles.iconButton}><Link href="/chat" aria-label="Kembali ke daftar chat"><ArrowLeft size={19} aria-hidden="true" /></Link></Button>
      <span className={styles.avatar} aria-hidden="true">{partnerName.trim().slice(0, 2).toLocaleUpperCase("id-ID")}</span>
      <div className={styles.chatHeading}>
        <h1 id="conversation-title">{partnerName}</h1>
        <p>{orderTitle}</p>
      </div>
      <Button variant="secondary" asChild className={styles.orderLink}><Link href={`/orders/${orderId}`}>Lihat pesanan</Link></Button>
    </header>
    <div className={styles.thread} ref={thread} tabIndex={0} aria-label="Riwayat chat" onScroll={event => {
      const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
      pinned.current = scrollHeight - scrollTop - clientHeight < 48;
      setAtLatest(pinned.current);
    }}>
      {loading && !page && <p className={styles.threadNotice} role="status">Memuat chat...</p>}
      {error && <div className={styles.threadNotice} role="alert"><p>{error}</p><Button variant="secondary" onClick={() => runtime.current?.refresh()}>Coba lagi</Button></div>}
      {page?.older && <div className={styles.threadNotice}><Button variant="secondary" disabled={loading} onClick={() => runtime.current?.older()}><ChevronUp size={17} aria-hidden="true" /> Pesan sebelumnya</Button></div>}
      {page && messages.length === 0 && <div className={styles.empty}>
        <MessageCircle size={29} aria-hidden="true" />
        <h2>Mulai percakapan</h2>
        <p>Kirim pesan ke {partnerName} untuk mengatur titipan.</p>
      </div>}
      <ol className={styles.messages} aria-label="Pesan" aria-live="polite" aria-relevant="additions">
        {messages.map((row, index) => {
          const own = row.senderId === memberId;
          const messageDay = day.format(new Date(row.createdAt));
          const prior = messages[index - 1];
          return <li key={row.id} className={styles.message}>
            {(!prior || day.format(new Date(prior.createdAt)) !== messageDay) && <p className={styles.dateLabel}>{messageDay}</p>}
            <div className={`${styles.bubble} ${own ? styles.outgoing : ""}`}>
              <span className={styles.screenReader}>{own ? "Kamu" : partnerName}</span>
              <p>{row.body}</p>
              <div className={styles.messageMeta}><time dateTime={row.createdAt}>{time.format(new Date(row.createdAt))}</time>{own && <Check size={14} aria-label="Terkirim" />}</div>
            </div>
          </li>;
        })}
        {attempts.map(attempt => <li key={attempt.id} className={styles.message}><div className={`${styles.bubble} ${styles.outgoing}`} data-failed={attempt.status === "failed"}>
          <p>{attempt.body}</p><p className={styles.messageMeta} role="status">{attempt.status === "sending" ? "Mengirim..." : "Kiriman belum terkonfirmasi"}</p>
          {attempt.error && <p className={styles.sendError} role="alert">{attempt.error}</p>}
          {attempt.status === "failed" && <Button variant="secondary" onClick={() => runtime.current?.send(attempt)}>Kirim ulang</Button>}
        </div></li>)}
      </ol>
    </div>
    {!atLatest && <Button variant="secondary" className={styles.latest} onClick={goToLatest}><ArrowDown size={16} aria-hidden="true" /> Ke pesan terbaru</Button>}
    {page?.closed ? <p className={styles.closed}>Percakapan ditutup</p> : <form className={styles.composer} onSubmit={event => { event.preventDefault(); sendDraft(); }}>
      <label className={styles.screenReader} htmlFor="chat-message">Tulis pesan</label>
      <textarea id="chat-message" placeholder="Tulis pesan..." value={draft} maxLength={1000} rows={1} onChange={event => setDraft(event.target.value)} onKeyDown={event => {
        if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && window.matchMedia("(pointer: fine)").matches) {
          event.preventDefault();
          sendDraft();
        }
      }} />
      <Button type="submit" aria-label="Kirim pesan" className={styles.iconButton} disabled={!page || !draft.trim() || attempts.some(row => row.status === "sending" && row.body === draft.trim())}><SendHorizontal size={20} aria-hidden="true" /></Button>
    </form>}
  </section>;
}
