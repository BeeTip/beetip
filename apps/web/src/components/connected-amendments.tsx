"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { amendmentCommandSchema, type AmendmentItem, type AmendmentView } from "@beetip/validation";
import { Button } from "./ui";
import styles from "./connected-order.module.css";

const endpoint = "/api/identity/amendments";
const money = new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 });
const labels = { pending: "Menunggu persetujuan", approved: "Disetujui", rejected: "Ditolak" };

function Terms({ items, budget }: { items: AmendmentItem[]; budget: number }) {
  return <>
    {items.length === 0 && <p>Tidak ada barang tersisa. Pesanan akan dibatalkan jika laporan disetujui.</p>}
    <ul className="list-disc break-words pl-5">{items.map((item, index) =>
      <li key={index}>{item.name} × {item.quantity} ({money.format(item.unitBudget)} per barang){item.specification && <span> · {item.specification}</span>}</li>
    )}</ul>
    <p>Batas belanja {money.format(budget)}.</p>
  </>;
}

function sameItem(before: AmendmentItem, after?: AmendmentItem) {
  return before.name === after?.name && before.specification === after.specification && before.quantity === after.quantity && before.unitBudget === after.unitBudget;
}

function ItemChange({ current, next, budget, nextBudget }: {
  current: AmendmentItem[]; next: AmendmentItem[]; budget: number; nextBudget: number;
}) {
  const removed = current.length > next.length;
  const changed = removed
    ? current.findIndex((_, index) => current.filter((_, other) => other !== index).every((item, position) => sameItem(item, next[position])))
    : current.findIndex((item, index) => !sameItem(item, next[index]));
  if (changed < 0) return <Terms items={next} budget={nextBudget} />;
  const before = current[changed];
  const after = removed ? undefined : next[changed];
  return <>
    <div className={styles.itemChange}>
      <div><p>Barang saat ini</p><strong>{before.quantity}× {before.name}</strong>{before.specification && <p>{before.specification}</p>}
        <p>{money.format(before.unitBudget)} per barang</p></div>
      <div><p>{removed ? "Perubahan" : "Barang pengganti"}</p>{after ? <><strong>{after.quantity}× {after.name}</strong>{after.specification && <p>{after.specification}</p>}
        <p>{money.format(after.unitBudget)} per barang</p></> : <strong>Hapus barang</strong>}</div>
    </div>
    {next.length > 0 ? <p>Batas belanja <strong>{money.format(budget)} → {money.format(nextBudget)}</strong>.</p>
      : <p>Pesanan akan dibatalkan jika laporan disetujui.</p>}
  </>;
}

function Proposal({ items, editableItems, disabled, propose }: {
  items: AmendmentItem[]; editableItems?: number[]; disabled: boolean;
  propose: (items: AmendmentItem[], reason: string) => void;
}) {
  const [selected, setSelected] = useState<number>();
  const [replacement, setReplacement] = useState("replace");
  const [price, setPrice] = useState(0);
  const editable = editableItems ?? items.map((_, index) => index);
  const item = selected === undefined ? undefined : items[selected];
  const remove = replacement === "remove";
  const otherItems = items.reduce((sum, line, index) => sum + (selected === index ? 0 : line.unitBudget * line.quantity), 0);
  const maxPrice = item ? Math.floor((150000 - otherItems) / item.quantity) : 150000;
  const budget = otherItems + (remove || !item ? 0 : item.quantity * price);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!item || selected === undefined || !editable.includes(selected)) return;
    const data = new FormData(event.currentTarget);
    const next = remove ? items.filter((_, index) => index !== selected) : items.map((line, index) => index === selected ? {
      name: String(data.get("name")), specification: String(data.get("specification")), quantity: item.quantity, unitBudget: price,
    } : line);
    propose(next, String(data.get("reason") ?? ""));
  }

  if (editable.length === 0) return <p>Semua barang sudah tercatat dalam progres belanja.</p>;
  return <form onSubmit={submit}><fieldset className="stack min-w-0" disabled={disabled}>
    <label className="field">Barang yang bermasalah<select required value={selected ?? ""} onChange={event => {
      const index = Number(event.target.value);
      setSelected(index);
      setReplacement("replace");
      setPrice(items[index].unitBudget);
    }}>
      <option value="" disabled>Pilih barang</option>
      {editable.map(index => <option key={index} value={index}>{items[index]?.name} ({items[index]?.quantity})</option>)}
    </select></label>
    {item && <>
      <fieldset className={styles.issueChoice}>
        <legend>Solusi untuk pelanggan</legend>
        <label><input type="radio" name="replacement" value="replace" checked={!remove} onChange={() => setReplacement("replace")} />Ganti barang</label>
        <label><input type="radio" name="replacement" value="remove" checked={remove} onChange={() => setReplacement("remove")} />Hapus barang</label>
      </fieldset>
      {!remove && <div className="stack" key={selected}>
        <label className="field">Nama barang pengganti<input name="name" placeholder="Contoh: Nasi bakar" required maxLength={100} /></label>
        <label className="field">Catatan barang pengganti (opsional)<input name="specification" maxLength={200} /></label>
        <label className="field">Harga per barang (Rp)<input type="number" inputMode="numeric" value={price || ""} required min={1000} max={maxPrice} onChange={event => setPrice(Number(event.target.value))} /></label>
      </div>}
      <label className="field">Alasan perubahan<textarea name="reason" placeholder="Contoh: Barang ini sudah habis di toko." required maxLength={400} /></label>
      <p>{remove && items.length === 1 ? "Jika pelanggan setuju, pesanan akan dibatalkan." : <>Batas belanja setelah perubahan <strong>{money.format(budget)}</strong>.</>}</p>
      {budget > 150000 && <p role="alert">Batas belanja maksimal Rp150.000.</p>}
      <Button type="submit" disabled={budget > 150000}>Kirim ke pelanggan</Button>
    </>}
  </fieldset></form>;
}

export function ConnectedAmendments({ orderId, memberId, refreshKey, completed, editableItems, onChange }: {
  orderId: string; memberId: string; refreshKey: number; completed?: boolean; editableItems?: number[]; onChange: () => void;
}) {
  const [view, setView] = useState<AmendmentView | null>(null);
  const [readError, setReadError] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(false);
  const attempt = useRef<{ body: string; action: string } | null>(null);
  const active = useRef(false);
  const pending = view?.history.find(entry => entry.state === "pending");

  useEffect(() => {
    const controller = new AbortController();
    void fetch(`${endpoint}?id=${encodeURIComponent(orderId)}`, {
      cache: "no-store", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
    }).then(async response => {
      const body = await response.json();
      if (!response.ok || body.memberId !== memberId || !body.amendment) throw new Error(body.message ?? "Status perubahan belum tersedia.");
      if (!controller.signal.aborted) {
        setView(body.amendment);
        setReadError("");
      }
    }).catch(failure => {
      if (!controller.signal.aborted) setReadError(failure.name === "Error" ? failure.message : "Status perubahan belum tersedia.");
    });
    return () => controller.abort();
  }, [orderId, memberId, refreshKey]);

  async function send() {
    if (!attempt.current || active.current) return;
    const { body, action } = attempt.current;
    active.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(endpoint, {
        method: "POST", cache: "no-store", signal: AbortSignal.timeout(15000),
        headers: { "Content-Type": "application/json", "X-Beetip-Member": memberId }, body,
      });
      const result = await response.json();
      if (response.ok && result.ok === true && typeof result.amendmentId === "string") {
        attempt.current = null;
        setView(null);
        setNotice(action === "propose" ? "Laporan dikirim ke pelanggan." : action === "approve" ? "Perubahan disetujui." : "Perubahan ditolak.");
        onChange();
      } else if ([400, 401, 403, 409].includes(response.status) && result.ok === false) {
        attempt.current = null;
        if (response.status === 409) setView(null);
        setError(result.message ?? "Periksa status perubahan terbaru.");
        onChange();
      } else {
        throw new Error();
      }
    } catch {
      setError("Hasil belum diketahui. Coba lagi untuk mengirim permintaan yang sama.");
    } finally {
      setRetry(attempt.current !== null);
      active.current = false;
      setBusy(false);
    }
  }

  function command(input: object) {
    if (!view || attempt.current) return;
    const parsed = amendmentCommandSchema.safeParse({ ...input, orderId, version: view.version, operationId: crypto.randomUUID() });
    if (!parsed.success) {
      setError("Periksa rincian barang, batas belanja, dan alasan perubahan.");
      return;
    }
    attempt.current = { body: JSON.stringify(parsed.data), action: parsed.data.action };
    void send();
  }

  return <section className="stack" aria-labelledby="amendments-title">
    <h2 id="amendments-title">Barang habis atau perlu diganti</h2>
    {readError && <div role="alert"><p>{readError}</p><Button type="button" onClick={onChange}>Coba lagi</Button></div>}
    {!view && !readError && <p role="status">Memuat rincian barang...</p>}
    {view && <>
      {view.version > 1 && <div className="stack">
        <h3>Barang dalam pesanan</h3>
        <Terms items={view.items} budget={view.budget} />
      </div>}
      {pending && <div className="stack">
        <h3>{labels.pending}</h3>
        <p className="break-words">{pending.reason}</p>
        <ItemChange current={view.items} next={pending.items} budget={view.budget} nextBudget={pending.budget} />
        {pending.items.length > 0 && <p>Total demo jika disetujui <strong>{money.format(pending.budget + view.fee)}</strong>, termasuk ongkos.</p>}
        <p>Belanja dilanjutkan setelah pelanggan memilih.</p>
        {view.editable && !completed && !view.provider && <>
          <Button type="button" disabled={busy || retry} onClick={() => command({ action: "approve", amendmentId: pending.id })}>Setujui perubahan</Button>
          <Button type="button" variant="secondary" disabled={busy || retry} onClick={() => command({ action: "reject", amendmentId: pending.id })}>Tolak perubahan</Button>
        </>}
      </div>}
      {view.editable && !completed && view.provider && !pending && <>
        <p>Pilih satu barang dan beri tahu pelanggan apa yang perlu diubah.</p>
        <Proposal key={view.version} items={view.items} editableItems={editableItems} disabled={busy || retry}
          propose={(items, reason) => command({ action: "propose", items, reason })} />
      </>}
      {!pending && (!view.editable || completed || !view.provider) && view.history.length === 0 && <p>Belum ada laporan masalah barang.</p>}
      {view.history.filter(entry => entry.state !== "pending").map(entry => <details key={entry.id}>
        <summary>Laporan {entry.revision} · {labels[entry.state]}</summary>
        <p className="break-words">{entry.reason}</p>
        <Terms items={entry.items} budget={entry.budget} />
      </details>)}
    </>}
    {busy && <p role="status">Menyimpan keputusan...</p>}
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert">{error}</p>}
    {retry && <Button type="button" disabled={busy} onClick={() => void send()}>Ulangi permintaan terakhir</Button>}
  </section>;
}
