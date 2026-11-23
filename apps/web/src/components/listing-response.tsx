"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { formatIDR, itemBudget, listingAvailability, type ShoppingItem } from "@beetip/domain";
import { useDemo } from "./demo-provider";
import { Back, Heading, ListingCard } from "./marketplace";
import { ItemEditor } from "./creation";
import { Amount, Button, Empty, Modal } from "./ui";

export function ListingResponse({ id }: { id: string }) {
  const { service, actorId, state, run } = useDemo(); const router = useRouter();
  const listing = service.queryListings().find(l => l.id === id);
  const [items, setItems] = useState<ShoppingItem[]>([{ name: "", specification: "", quantity: 1, unitBudget: 30000 }]);
  const [destination, setDestination] = useState("");
  const [error, setError] = useState("");
  const [now, setNow] = useState(Date.now);
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, []);
  if (!listing) return <Empty title="Listing tidak ditemukan">Kembali ke beranda untuk memilih titipan lainnya.</Empty>;
  const owner = actorId === listing.ownerId;
  const request = listing.type === "request";
  const available = listingAvailability(listing, state.orders, now);
  const verified = state.members.find(m => m.id === actorId)?.verified;
  const blocked = !verified ? "Verifikasi keanggotaan diperlukan." : available !== "Tersedia" ? available : "";
  const budget = request ? listing.budget : itemBudget(items);
  const orders = service.queryOrders().filter(order => order.listingId === id);
  function placeOrder() {
    const result = run(request ? { type: "takeRequest", listingId: id } : { type: "orderTrip", listingId: id, items, destination });
    if (result.ok) router.push(`/orders/${result.value}`);
    else setError(result.message);
  }
  const totals = <div className="info-box">
    <Amount label="Batas belanja" value={formatIDR(budget)} />
    <Amount label="Ongkos jasa" value={formatIDR(listing.fee)} />
    <Amount label="Total maks." value={formatIDR(budget + listing.fee)} strong />
  </div>;
  return <><Back /><Heading title={listing.title} subtitle={listing.shop} />
    <div className="detail-grid">
      <div className="stack">
        <ListingCard listing={listing} />
        <section className="panel stack">
          <h2>{request ? "Barang titipan" : "Rincian jasa titip"}</h2>
          <p>{request ? listing.item : `Menerima titipan kategori ${listing.category}.`}</p>
          <p>Pengantaran <strong>{listing.window}</strong></p>
          <p>Area pengantaran {listing.area}</p>
          {!request && <p>Kapasitas {listing.capacity} pelanggan</p>}
        </section>
      </div>
      <section className="panel stack">
        <h2>{owner ? "Pesanan dari listing ini" : request ? "Rincian biaya" : "Titip di sini"}</h2>
        {!owner && blocked && <p className="warning-box" role="status">{blocked}</p>}
        {!owner && request && <>
          {totals}
          <Modal title="Ambil titipan ini?" description="Pelanggan akan membayar secara simulasi agar kamu bisa mulai belanja." trigger={<Button disabled={!!blocked}>Ambil titipan</Button>}>
            <div className="stack"><p>{listing.item}</p><p>{listing.window}</p>
              <Button onClick={placeOrder}>Ambil titipan sekarang</Button>
              {error && <p role="alert">{error}</p>}
            </div>
          </Modal>
        </>}
        {!owner && !request && <form className="stack" onSubmit={event => { event.preventDefault(); placeOrder(); }}>
          <ItemEditor items={items} onChange={setItems} />
          <label className="field">Alamat tujuan<input placeholder="Contoh: Lobi Gedung A" required maxLength={200} value={destination} onChange={event => setDestination(event.target.value)} /></label>
          {totals}
          {error && <p className="error-text" role="alert">{error}</p>}
          <Button disabled={!!blocked} type="submit">Pesan titipan</Button>
        </form>}
        {owner && <>
          {orders.length ? orders.map(order => <Button key={order.id} variant="secondary" asChild><Link href={`/orders/${order.id}`}>Lihat pesanan {order.id.slice(0, 13)}</Link></Button>) : <p>Belum ada pesanan.</p>}
          {available !== "Tersedia" && <p className="warning-box">{available}</p>}
          {!listing.cancelled && <Modal title="Batalkan listing?" description="Listing akan ditutup untuk titipan baru. Pesanan yang sudah diterima tetap berjalan." trigger={<Button type="button" variant="danger">Batalkan listing</Button>}>
            <Button type="button" variant="danger" onClick={() => { const result = run({ type: "cancelListing", listingId: id }); if (!result.ok) setError(result.message); }}>Ya, batalkan listing</Button>
            {error && <p role="alert">{error}</p>}
          </Modal>}
        </>}
      </section>
    </div>
  </>;
}
