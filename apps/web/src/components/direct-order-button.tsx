"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, LoaderCircle } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "./ui";

export function DirectOrderButton({ listingId, listingVersion, kind, memberId, onConflict }: {
  listingId: string;
  listingVersion: number;
  kind: "request" | "trip";
  memberId: string | null;
  onConflict?: () => void;
}) {
  const router = useRouter();
  const attempt = useRef<{ operationId: string; listingId: string; listingVersion: number } | null>(null);
  const submitting = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [orderId, setOrderId] = useState("");
  const label = kind === "request" ? "Ambil titipan" : "Pesan titipan";

  async function placeOrder() {
    if (!memberId || submitting.current || orderId) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    attempt.current ??= { operationId: crypto.randomUUID(), listingId, listingVersion };
    try {
      const response = await fetch("/api/identity/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Beetip-Member": memberId },
        body: JSON.stringify(attempt.current),
        signal: AbortSignal.timeout(15000),
      });
      const result = await response.json();
      if (response.status === 401) {
        router.push(`/login?next=${encodeURIComponent(`/listings/${listingId}`)}`);
        return;
      }
      if (!response.ok || !result.ok || typeof result.orderId !== "string") {
        if ([400, 403, 409].includes(response.status)) attempt.current = null;
        if (response.status === 409) onConflict?.();
        setError(result.message ?? "Pesanan belum bisa dibuat. Coba lagi.");
        return;
      }
      setOrderId(result.orderId);
      router.push(`/orders/${result.orderId}`);
    } catch {
      setError("Sambungan terputus. Coba lagi untuk melanjutkan pesanan yang sama.");
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  if (!memberId) return <Link className="button button-primary" href={`/login?next=${encodeURIComponent(`/listings/${listingId}`)}`}>{label}<ArrowRight size={18} aria-hidden="true" /></Link>;
  if (orderId) return <Link className="button button-primary" href={`/orders/${orderId}`}>Lihat pesanan<ArrowRight size={18} aria-hidden="true" /></Link>;
  return <div className="stack">
    <Button disabled={busy} aria-busy={busy} onClick={() => void placeOrder()}>
      {busy ? "Membuat pesanan..." : label}
      {busy ? <LoaderCircle size={18} aria-hidden="true" /> : <ArrowRight size={18} aria-hidden="true" />}
    </Button>
    {error && <p className="info-box" role="alert">{error}</p>}
  </div>;
}
