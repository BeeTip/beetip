"use client";

import Image from "next/image";
import Link from "next/link";
import { ArrowLeft, CalendarClock, ChevronRight, Clock3, MapPin, Package, Plus, Search, ShoppingBag, SlidersHorizontal, Store, Users, Wallet, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { connectedListingSchema, wibInput, wibTimestamp, type ConnectedListingInput, type OwnListing, type PublicListing } from "@beetip/validation";
import { DirectOrderButton } from "./direct-order-button";
import { Badge, Button, Empty, Modal } from "./ui";

const money = (amount: number) => new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(amount);
const time = (value: string) => new Intl.DateTimeFormat("id-ID", { timeZone: "Asia/Jakarta", dateStyle: "medium", timeStyle: "short" }).format(new Date(value)) + " WIB";
type Cursor = { before: string; beforeId: string };

export function PrivateListings({ memberId, children }: { memberId: string; children: ReactNode }) {
  const [allowed, setAllowed] = useState(true);
  useEffect(() => {
    let disposed = false;
    let generation = 0;
    async function check() {
      if (document.visibilityState !== "visible") return;
      const current = ++generation;
      try {
        const data = await read("/api/identity/member");
        if (!disposed && current === generation && data.memberId !== memberId) setAllowed(false);
      } catch { if (!disposed && current === generation) setAllowed(false); }
    }
    function changed(event: StorageEvent) { if (event.key === "beetip-auth-change") { generation++; setAllowed(false); } }
    window.addEventListener("storage", changed);
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    const timer = setInterval(check, 30000);
    return () => { disposed = true; generation++; clearInterval(timer); window.removeEventListener("storage", changed); window.removeEventListener("focus", check); document.removeEventListener("visibilitychange", check); };
  }, [memberId]);
  return allowed ? children : <section className="panel stack"><h1>Sesi akun berubah</h1><p>Muat ulang untuk melanjutkan dengan akun saat ini.</p><Button onClick={() => window.location.reload()}>Muat ulang</Button></section>;
}

async function read(url: string, signal?: AbortSignal) {
  const response = await fetch(url, { cache: "no-store", signal });
  const data = await response.json();
  if (!response.ok || !data.ok) throw new Error(data.message ?? "Listing belum dapat dimuat. Coba lagi.");
  return data;
}

const categories = ["Semua", "Makanan", "Minuman", "Belanja"] as const;
const listingKinds = { all: "Semua", request: "Butuh titip", trip: "Jasa titip" };
const categoryArt = { Makanan: "/food.svg", Minuman: "/drink.svg", Belanja: "/bag.svg" };
const initialFilters = { search: "", type: "all", category: "Semua", date: "" };
const shortDate = new Intl.DateTimeFormat("id-ID", { timeZone: "Asia/Jakarta", day: "numeric", month: "long" });
const clock = new Intl.DateTimeFormat("id-ID", { timeZone: "Asia/Jakarta", hour: "2-digit", minute: "2-digit" });

function deliveryWindow(start: string, end: string) {
  const first = new Date(start);
  const last = new Date(end);
  if (wibInput(start).slice(0, 10) !== wibInput(end).slice(0, 10)) return `${time(start)} sampai ${time(end)}`;
  return `${shortDate.format(first)}, ${clock.format(first)}–${clock.format(last)} WIB`;
}

function ListingImage({ category, className }: { category: PublicListing["category"]; className: string }) {
  return <div className={`${className} market-art-${category}`} aria-hidden="true">
    <Image src={categoryArt[category]} width={112} height={112} alt="" />
  </div>;
}

function ListingCard({ listing, own, orderCount, loadedAt }: { listing: PublicListing; own: boolean; orderCount: number; loadedAt: number }) {
  const statuses = { active: "Menunggu", paused: "Dijeda", closed: "Ditutup", removed: "Dihapus oleh operator" };
  const expired = Date.parse(listing.cutoff) <= loadedAt;
  const status = listing.status === "active" && expired ? "Ditutup" : statuses[listing.status];
  const canEdit = !expired && listing.status !== "removed" && listing.status !== "closed" && (!orderCount || listing.type === "trip");
  const destination = own ? canEdit ? `/listings/new?edit=${listing.id}` : null : `/listings/${listing.id}`;

  return <article className="market-card">
    <div className="market-card-top">
      <ListingImage className="market-card-art" category={listing.category} />
      <div className="market-card-heading">
        <div className="badge-row">
          <Badge tone={listing.type === "request" ? "warning" : "success"}>{listingKinds[listing.type]}</Badge>
          {own && <Badge>{listing.type === "request" && orderCount ? "Sudah diambil" : status}</Badge>}
          {own && listing.type === "trip" && orderCount > 0 && <Badge>{orderCount} pesanan masuk</Badge>}
        </div>
        <h3>{listing.title}</h3>
        <p><MapPin size={15} aria-hidden="true" />{listing.shop} · {listing.area}</p>
        <p><Clock3 size={15} aria-hidden="true" />{shortDate.format(new Date(listing.start))}, {clock.format(new Date(listing.start))} WIB</p>
      </div>
    </div>
    <div className="market-card-footer">
      <div><span>Ongkos jasa</span><strong>{money(listing.fee)}</strong></div>
      {destination && <Button asChild variant="secondary"><Link href={destination}>{own ? "Ubah listing" : "Lihat detail"} <ChevronRight size={16} aria-hidden="true" /></Link></Button>}
    </div>
  </article>;
}

export function ConnectedBoard({ own = false }: { own?: boolean }) {
  const [filters, setFilters] = useState(initialFilters);
  const [search, setSearch] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [rows, setRows] = useState<PublicListing[]>([]);
  const [orderCounts, setOrderCounts] = useState<Record<string, number>>({});
  const [loadedAt, setLoadedAt] = useState(0);
  const [next, setNext] = useState<Cursor | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const active = useRef<AbortController | null>(null);
  const query = own ? "" : new URLSearchParams(Object.entries({ ...filters, search }).filter(([, value]) => value !== "")).toString();
  const filterCount = Number(filters.category !== "Semua") + Number(Boolean(filters.date));
  const filtered = Boolean(search || filterCount || filters.type !== "all");
  const load = useCallback(async (cursor?: Cursor) => {
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    setLoading(true); setError("");
    if (!cursor) setNext(null);
    try {
      const params = new URLSearchParams(query);
      if (cursor) { params.set("before", cursor.before); params.set("beforeId", cursor.beforeId); }
      const data = await read(`${own ? "/api/identity/listings" : "/api/listings"}?${params}`, controller.signal);
      if (controller.signal.aborted) return;
      setRows(previous => cursor ? [...previous, ...data.listings.filter((row: PublicListing) => !previous.some(item => item.id === row.id))] : data.listings);
      if (own) {
        setOrderCounts(previous => cursor ? { ...previous, ...data.orderCounts } : data.orderCounts ?? {});
        setLoadedAt(Date.now());
      }
      setNext(data.next);
    } catch (error) { if (!controller.signal.aborted) setError(error instanceof Error ? error.message : "Gagal memuat listing."); }
    finally { if (!controller.signal.aborted) setLoading(false); }
  }, [own, query]);
  useEffect(() => { const timer = setTimeout(() => void load(), 0); return () => { clearTimeout(timer); active.current?.abort(); }; }, [load]);
  useEffect(() => {
    const timer = setTimeout(() => setSearch(filters.search.trim()), 260);
    return () => clearTimeout(timer);
  }, [filters.search]);

  function submitSearch(event: FormEvent) {
    event.preventDefault();
    setSearch(filters.search.trim());
  }

  function resetFilters() {
    setFilters(initialFilters);
    setSearch("");
  }

  return <section className="market-board">
    {own ? <header className="market-own-heading">
      <div><h1>Listing Saya</h1><p>Pantau status titipan dan jasa titip yang kamu buka.</p></div>
    </header> : <>
      <header className="market-hero">
        <div className="market-hero-copy">
          <span><MapPin size={15} aria-hidden="true" />Komunitas Alam Sutera</span>
          <h1>Mau titip apa<br />hari ini?</h1>
          <p>Cari jastiper untuk titipanmu, atau ambil titipan saat kamu sekalian belanja.</p>
        </div>
        <div className="market-hero-art" aria-hidden="true">
          <div className="market-hero-drink"><Image src="/drink.svg" width={100} height={100} alt="" priority /></div>
          <div className="market-hero-food"><Image src="/food.svg" width={138} height={138} alt="" priority /></div>
          <div className="market-hero-bag"><Image src="/bag.svg" width={82} height={82} alt="" priority /></div>
        </div>
      </header>
      <div className="market-controls">
        <div className="market-search-row">
          <form className="search-bar market-search" role="search" onSubmit={submitSearch}>
            <Search size={19} aria-hidden="true" />
            <input type="search" aria-label="Cari listing" placeholder="Cari titipan atau toko" value={filters.search} maxLength={100} onChange={event => setFilters({ ...filters, search: event.target.value })} />
          </form>
          <Button variant="secondary" className="market-filter-trigger" aria-expanded={filtersOpen} aria-controls="market-filters" onClick={() => setFiltersOpen(!filtersOpen)}>
            <SlidersHorizontal size={18} aria-hidden="true" />Filter{filterCount > 0 && <span>{filterCount}</span>}
          </Button>
        </div>
        <div className="market-filter-panel" id="market-filters" hidden={!filtersOpen}>
          <div role="group" aria-label="Kategori" className="market-chips">{categories.map(category => <button type="button" className="chip" key={category} aria-pressed={filters.category === category} onClick={() => setFilters({ ...filters, category })}>{category}</button>)}</div>
          <label className="field">Tanggal pengantaran (WIB)<input type="date" value={filters.date} onChange={event => setFilters({ ...filters, date: event.target.value })} /></label>
          {filterCount > 0 && <Button variant="ghost" onClick={() => setFilters({ ...filters, date: "", category: "Semua" })}><X size={15} aria-hidden="true" />Hapus filter</Button>}
        </div>
        <div className="market-kind-tabs" role="group" aria-label="Jenis listing">{Object.entries(listingKinds).map(([kind, label]) => <button type="button" key={kind} aria-pressed={filters.type === kind} onClick={() => setFilters({ ...filters, type: kind })}>{label}</button>)}</div>
      </div>
      <Link className="create-fab market-create-fab" href="/listings/new" aria-label="Buat listing"><Plus size={27} aria-hidden="true" /></Link>
    </>}
    <section aria-labelledby="market-results-heading" aria-busy={loading}>
      <div className="market-results-heading"><h2 id="market-results-heading">{own ? "Listing yang kamu buat" : "Temukan titipan"}</h2><span role="status">{loading ? "Memuat listing…" : `${rows.length}${next ? "+" : ""} listing`}</span></div>
      {error && <div role="alert" className="market-load-error info-box"><p>{error}</p><Button variant="secondary" onClick={() => void load(rows.length && next ? next : undefined)}>Coba lagi</Button></div>}
      {!loading && !error && rows.length === 0 && <div className="market-empty"><Empty title={filtered ? "Listing belum ditemukan" : "Belum ada listing"}>
        {filtered ? "Coba kata kunci, kategori, atau tanggal lain." : own ? "Listing yang kamu buat akan muncul di sini." : "Jadilah yang pertama membuat titipan di sekitarmu."}
      </Empty>
      {filtered && <Button variant="secondary" onClick={resetFilters}>Reset pencarian</Button>}</div>}
      <div className="market-grid">
        {loading && rows.length === 0 && [0, 1, 2].map(index => <div className="market-skeleton" aria-hidden="true" key={index}><span /><span /></div>)}
        {rows.map(listing => <ListingCard key={listing.id} listing={listing} own={own} orderCount={orderCounts[listing.id] ?? 0} loadedAt={loadedAt} />)}
      </div>
      {next && !loading && !error && <Button className="market-load-more" variant="secondary" onClick={() => void load(next)}>Muat lebih banyak</Button>}
    </section>
  </section>;
}

export function ConnectedListingDetail({ id, memberId = null, isOwn = false, suspended = false }: { id: string; memberId?: string | null; isOwn?: boolean; suspended?: boolean }) {
  const [listing, setListing] = useState<PublicListing | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void read(`/api/listings?id=${encodeURIComponent(id)}`, controller.signal).then(data => { if (!controller.signal.aborted) setListing(data.listings[0] ?? null); }).catch(error => { if (!controller.signal.aborted) setError(error.message); }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [id, attempt]);
  return <section className="market-detail">
    <Button className="market-back" variant="secondary" asChild><Link href="/"><ArrowLeft size={18} aria-hidden="true" />Jelajahi listing</Link></Button>
    {loading && <p role="status" className="market-detail-loading">Memuat detail…</p>}
    {error && <div className="panel stack" role="alert"><p>{error}</p><Button onClick={() => { setLoading(true); setError(""); setAttempt(attempt + 1); }}>Coba lagi</Button></div>}
    {!loading && !error && !listing && <Empty title="Listing tidak tersedia">Listing mungkin sudah ditutup atau melewati batas waktu pemesanan.</Empty>}
    {listing && <>
      <header className="market-detail-hero">
        <ListingImage className="market-detail-art" category={listing.category} />
        <div>
          <div className="badge-row"><Badge tone={listing.type === "request" ? "warning" : "success"}>{listingKinds[listing.type]}</Badge><Badge>{listing.category}</Badge></div>
          <h1>{listing.title}</h1>
          <p><MapPin size={18} aria-hidden="true" />{listing.shop} · {listing.area}</p>
        </div>
      </header>
      <div className="market-detail-body">
        <div className="market-detail-main">
          <section className="panel market-detail-panel">
            <h2><ShoppingBag size={21} aria-hidden="true" />Barang titipan <span>{listing.items.length} jenis</span></h2>
            <ul className="market-items">{listing.items.map((item, index) => <li key={index}>
              <span className="market-item-quantity">{item.quantity}×</span>
              <span><strong>{item.name}</strong>{item.specification && <small>{item.specification}</small>}</span>
              <span className="market-item-price"><strong>{money(item.unitBudget)}</strong><small>Maks. per item</small></span>
            </li>)}</ul>
          </section>
          <section className="panel market-detail-panel">
            <h2><CalendarClock size={21} aria-hidden="true" />Jadwal</h2>
            <dl className="market-detail-facts">
              <div><span className="market-fact-icon"><MapPin size={18} aria-hidden="true" /></span><div><dt>Pengantaran</dt><dd>{deliveryWindow(listing.start, listing.end)}</dd></div></div>
              <div><span className="market-fact-icon"><Clock3 size={18} aria-hidden="true" /></span><div><dt>Terima titipan sampai</dt><dd>{time(listing.cutoff)}</dd></div></div>
              {listing.type === "trip" && <div><span className="market-fact-icon"><Users size={18} aria-hidden="true" /></span><div><dt>Kapasitas</dt><dd>{listing.capacity} pelanggan</dd></div></div>}
            </dl>
          </section>
        </div>
        <aside className="panel market-detail-panel market-costs">
          <h2><Wallet size={21} aria-hidden="true" />Rincian biaya</h2>
          <dl className="market-cost-lines">
            <div><dt>Batas belanja</dt><dd>{money(listing.budget)}</dd></div>
            <div><dt>Ongkos jasa</dt><dd>{money(listing.fee)}</dd></div>
            <div><dt>Total maks.</dt><dd>{money(listing.budget + listing.fee)}</dd></div>
          </dl>
          {isOwn ? <Button variant="secondary" asChild><Link href="/account/listings">Listing Saya <ChevronRight size={18} aria-hidden="true" /></Link></Button> : suspended ? <p>Akses pemesanan akunmu dibatasi.</p> : <DirectOrderButton key={listing.version} listingId={listing.id} listingVersion={listing.version} kind={listing.type} memberId={memberId} onConflict={() => setAttempt(value => value + 1)} />}
          <p>Alamat lengkap dibagikan kepada peserta setelah pesanan dibuat.</p>
        </aside>
      </div>
    </>}
  </section>;
}

function initialListing(): ConnectedListingInput {
  const start = new Date(Date.now() + 86400000).toISOString();
  return { type: "request", title: "", shop: "", category: "Makanan", area: "Alam Sutera", destination: "", items: [{ name: "", specification: "", quantity: 0, unitBudget: 0 }], fee: 5000, bound: 5000, negotiable: false, capacity: 1, spendingCapacity: 150000, start, end: new Date(Date.now() + 90000000).toISOString(), cutoff: new Date(Date.now() + 82800000).toISOString(), status: "active" };
}

export function ConnectedListingForm({ editId, memberId }: { editId?: string; memberId: string }) {
  const [value, setValue] = useState<ConnectedListingInput>(initialListing);
  const [published, setPublished] = useState<ConnectedListingInput | null>(null);
  const [moderated, setModerated] = useState(false);
  const [loadedAt, setLoadedAt] = useState(0);
  const [version, setVersion] = useState(0);
  const [loading, setLoading] = useState(Boolean(editId));
  const [ready, setReady] = useState(!editId);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef<{ operationId: string; listingId: string; version: number; listing: ConnectedListingInput } | null>(null);
  const [saved, setSaved] = useState<{ id: string; closed: boolean } | null>(null);
  useEffect(() => {
    if (!editId) return;
    const controller = new AbortController();
    void read(`/api/identity/listings?id=${encodeURIComponent(editId)}`, controller.signal).then(data => {
      if (controller.signal.aborted) return;
      const row: OwnListing | undefined = data.listings[0];
      if (!row) throw new Error("Listing tidak ditemukan atau bukan milikmu.");
      if (row.status === "removed") throw new Error("Listing ini dihapus oleh operator.");
      const parsed = connectedListingSchema.parse({
        ...Object.fromEntries(Object.entries(row).filter(([key]) => !["id", "version", "created_at", "budget", "moderated"].includes(key))),
        bound: row.fee,
        negotiable: false,
      });
      setModerated(Boolean(row.moderated));
      setPublished(parsed);
      setLoadedAt(Date.now());
      setValue(parsed); setVersion(row.version); setReady(true);
    }).catch(error => { if (!controller.signal.aborted) setError(error.message); }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [editId, attempt]);
  function update<Key extends keyof ConnectedListingInput>(key: Key, next: ConnectedListingInput[Key]) { setValue(previous => ({ ...previous, [key]: next })); }
  async function save(listing: ConnectedListingInput, cancelled = false) {
    if (busy) return;
    const parsed = connectedListingSchema.safeParse(listing);
    if (!parsed.success) { setError(parsed.error.issues.map(issue => `${issue.path.join(".")}: ${issue.message}`).join(" ")); return; }
    if (pending.current && JSON.stringify(pending.current.listing) !== JSON.stringify(parsed.data)) { setError("Hasil penyimpanan sebelumnya belum diketahui. Muat ulang listing saya sebelum mengirim perubahan baru."); return; }
    pending.current ??= { operationId: crypto.randomUUID(), listingId: editId ?? crypto.randomUUID(), version, listing: parsed.data };
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/identity/listings", { method: "POST", headers: { "Content-Type": "application/json", "X-Beetip-Member": memberId }, body: JSON.stringify(pending.current) });
      const data = await response.json();
      if (!response.ok) { if (response.status !== 503) pending.current = null; throw new Error(data.message); }
      setSaved({ id: data.listingId, closed: cancelled });
    } catch (error) { setError(error instanceof Error ? error.message : "Gagal menyimpan. Coba lagi dengan data yang sama."); }
    finally { setBusy(false); }
  }
  if (loading) return <p role="status">Memuat listing...</p>;
  if (saved) return <section className="panel stack">
    <h1>{saved.closed ? "Listing dibatalkan" : "Listing tersimpan"}</h1>
    <p>{saved.closed ? "Listing sudah ditutup untuk titipan baru." : "Jadwal ditampilkan dalam WIB. Listing aktif tampil selama batas waktu belum lewat."}</p>
    {!saved.closed && <Link className="button button-primary" href={`/listings/${saved.id}`}>Lihat listing</Link>}
    <Link className="button button-secondary" href="/account/listings">Listing saya</Link>
  </section>;
  const canCancel = editId && published && !moderated && published.status !== "closed" && Date.parse(published.cutoff) > loadedAt;
  return <section className="stack listing-editor">
    <header>
      <Link className="back-link" href={editId ? "/account/listings" : "/"}><ArrowLeft size={16} aria-hidden="true" />{editId ? "Listing saya" : "Jelajahi listing"}</Link>
      <h1>{editId ? "Ubah listing" : "Buat listing"}</h1>
    </header>
    {error && <div role="alert" className="info-box"><p>{error}</p>{editId && <Button onClick={() => { pending.current = null; setLoading(true); setReady(false); setError(""); setAttempt(attempt + 1); }}>Muat ulang listing</Button>}</div>}
    {ready && moderated && <p className="info-box">Listing sedang dimoderasi. Perubahan jadwal akan tersimpan, dan operator menentukan kapan listing dapat dibuka kembali.</p>}
    {ready && <form className="stack" onSubmit={event => { event.preventDefault(); void save({ ...value, negotiable: false, bound: value.fee }); }}>
      <fieldset disabled={busy} className="stack listing-fields">
        <section className="panel listing-section">
          <h2><Store size={21} aria-hidden="true" />Tentang listing</h2>
          <div className="form-grid">
            <label className="field">Jenis listing<select value={value.type} onChange={event => { update("type", event.target.value as ConnectedListingInput["type"]); update("capacity", 1); }}><option value="request">Butuh titip</option><option value="trip">Buka jasa titip</option></select></label>
            <label className="field">Kategori<select value={value.category} onChange={event => update("category", event.target.value as ConnectedListingInput["category"])}>{["Makanan", "Minuman", "Belanja"].map(category => <option key={category}>{category}</option>)}</select></label>
            <label className="field">Judul<input required minLength={4} maxLength={100} placeholder="Contoh: Titip makan siang" value={value.title} onChange={event => update("title", event.target.value)} /></label>
            <label className="field">Tempat belanja<input required minLength={2} maxLength={100} placeholder="Contoh: AEON Mall Alam Sutera" value={value.shop} onChange={event => update("shop", event.target.value)} /></label>
          </div>
        </section>
        <section className="panel listing-section">
          <h2><Package size={21} aria-hidden="true" />Rincian barang</h2>
          {value.items.map((item, index) => <fieldset className="item-row" key={index}>
            <legend>Barang {index + 1}</legend>
            <div className="form-grid">
              {([
                ["name", "Nama barang", "text", "Contoh: Nasi ayam"],
                ["specification", "Spesifikasi (opsional)", "text", "Contoh: Sambal dipisah"],
                ["quantity", "Jumlah", "number", "Contoh: 2"],
                ["unitBudget", "Batas harga satuan (Rp)", "number", "Contoh: 25000"],
              ] as const).map(([key, label, type, placeholder]) => <label className="field" key={key}>{label} {index + 1}
                <input type={type} placeholder={placeholder} required={key !== "specification"} min={key === "quantity" ? 1 : key === "unitBudget" ? 1000 : undefined} max={key === "quantity" ? 50 : key === "unitBudget" ? 150000 : undefined} maxLength={key === "specification" ? 200 : 100} step={type === "number" ? 1 : undefined} value={type === "number" && item[key] === 0 ? "" : item[key]} onChange={event => update("items", value.items.map((row, position) => position === index ? { ...row, [key]: type === "number" ? Number(event.target.value) : event.target.value } : row))} />
              </label>)}
            </div>
            {value.items.length > 1 && <Button type="button" variant="ghost" onClick={() => update("items", value.items.filter((_, position) => position !== index))}>Hapus barang {index + 1}</Button>}
          </fieldset>)}
          {value.items.length < 20 && <Button type="button" variant="secondary" onClick={() => update("items", [...value.items, { name: "", specification: "", quantity: 0, unitBudget: 0 }])}><Plus size={17} aria-hidden="true" />Tambah barang</Button>}
          <p>Total batas belanja <strong>{money(value.items.reduce((sum, item) => sum + item.quantity * item.unitBudget, 0))}</strong> (maksimal Rp150.000)</p>
        </section>
        <section className="panel listing-section">
          <h2><MapPin size={21} aria-hidden="true" />Tujuan pengantaran</h2>
          <label className="field">Alamat tujuan<input required minLength={2} maxLength={200} autoComplete="street-address" placeholder="Contoh: Lobi Gedung A, Kampus Alam Sutera" value={value.destination} onChange={event => update("destination", event.target.value)} aria-describedby="listing-address-help" /></label>
          <p id="listing-address-help" className="small">Alamat lengkap dibagikan kepada peserta setelah pesanan diterima.</p>
        </section>
        <section className="panel listing-section">
          <h2><CalendarClock size={21} aria-hidden="true" />Jadwal pengantaran</h2>
          <div className="form-grid">{([["cutoff", "Terima titipan sampai (WIB)"], ["start", "Awal pengantaran (WIB)"], ["end", "Akhir pengantaran (WIB)"]] as const).map(([key, label]) => <label className="field" key={key}>{label}<input type="datetime-local" required value={wibInput(value[key])} onChange={event => { if (event.target.value) update(key, wibTimestamp(event.target.value)); }} /></label>)}</div>
        </section>
        <section className="panel listing-section">
          <h2><Wallet size={21} aria-hidden="true" />Biaya dan kapasitas</h2>
          <div className="form-grid">
            <label className="field">Ongkos jasa tetap (Rp)<input type="number" required min={0} max={150000} step={1} value={Number.isNaN(value.fee) ? "" : value.fee} onChange={event => update("fee", event.target.valueAsNumber)} /></label>
            {value.type === "trip" && <label className="field">Kapasitas pelanggan<input type="number" required min={1} max={3} value={Number.isNaN(value.capacity) ? "" : value.capacity} onChange={event => update("capacity", event.target.valueAsNumber)} /></label>}
            <label className="field">Kapasitas belanja (Rp)<input type="number" required min={1000} max={450000} step={1} value={Number.isNaN(value.spendingCapacity) ? "" : value.spendingCapacity} onChange={event => update("spendingCapacity", event.target.valueAsNumber)} /></label>
          </div>
        </section>
        <Button type="submit">{busy ? "Menyimpan..." : editId ? "Simpan perubahan" : "Terbitkan listing"}</Button>
      </fieldset>
    </form>}
    {ready && canCancel && <Modal title="Batalkan listing?" description="Listing akan ditutup untuk titipan baru. Pesanan yang sudah diterima tetap berjalan." trigger={<Button type="button" variant="danger" disabled={busy}>Batalkan listing</Button>}>
      <div className="actions"><Button type="button" variant="danger" disabled={busy} onClick={() => { if (published) void save({ ...published, status: "closed" }, true); }}>{busy ? "Menyimpan..." : "Ya, batalkan listing"}</Button></div>
      {error && <p role="alert">{error}</p>}
    </Modal>}
  </section>;
}
