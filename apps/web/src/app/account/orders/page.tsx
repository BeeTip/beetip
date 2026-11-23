import Link from "next/link";
import { ArrowRight, ChevronRight, Package, ShoppingBag, Truck } from "lucide-react";
import { redirect } from "next/navigation";
import { ordersPageSchema } from "@beetip/validation";
import { AccountUnavailable } from "../../../components/account-unavailable";
import { PrivateListings } from "../../../components/connected-listings";
import { connectedOrderState } from "../../../components/connected-order-state";
import { currentMember, identityClient } from "../../../server/identity/client";
import { identityConfigured, mode } from "../../../server/identity/config";
import styles from "../../../components/connected-order.module.css";

function ordersHref(asProvider: boolean, before?: string, beforeId?: string) {
  const query = new URLSearchParams();
  if (asProvider) query.set("sebagai", "jastiper");
  if (before && beforeId) { query.set("before", before); query.set("beforeId", beforeId); }
  return query.size ? `/account/orders?${query}` : "/account/orders";
}

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  if (mode() === "demo") redirect("/orders");
  const { sebagai, ...cursor } = await searchParams;
  const asProvider = sebagai === "jastiper";
  const entry = ordersHref(asProvider);
  if (!identityConfigured()) return <AccountUnavailable title="Pesanan belum dapat dimuat" retryHref={entry} />;
  const member = await currentMember();
  if (!member) redirect(`/login?next=${encodeURIComponent(entry)}`);
  if (member.status === "suspended") return <p>Akses akun dibatasi.</p>;
  const parsed = ordersPageSchema.safeParse(cursor);
  if (!parsed.success || (sebagai !== undefined && !asProvider)) return <p>Periksa alamat halaman.</p>;
  const client = await identityClient();
  const { data, error } = await client.rpc("browse_order_activity", { p_role: asProvider ? "provider" : "customer", p_before: parsed.data.before, p_before_id: parsed.data.beforeId });
  if (error) return <AccountUnavailable title="Pesanan belum dapat dimuat" retryHref={ordersHref(asProvider, parsed.data.before, parsed.data.beforeId)} />;
  const rows = data as unknown as { id: string; title: string; state: string; created_at: string; counterpartName: string }[];
  const last = rows.slice(0, 20).at(-1);
  const RoleIcon = asProvider ? Truck : ShoppingBag;
  return <PrivateListings key={member.id} memberId={member.id}><section className={styles.orderList}>
    <header className={styles.pageHeading}><h1>Pesanan</h1></header>
    <nav aria-label="Peran dalam pesanan" className={styles.roleSwitch}>
      <Link href={ordersHref(false)} aria-current={asProvider ? undefined : "page"}><ShoppingBag size={18} aria-hidden />Titipan Saya</Link>
      <Link href={ordersHref(true)} aria-current={asProvider ? "page" : undefined}><Truck size={18} aria-hidden />Saya Ambil</Link>
    </nav>
    {rows.length === 0 ? <div className={`panel ${styles.listEmpty}`}>
      <span className={styles.statusIcon}><RoleIcon size={24} aria-hidden /></span><h2>{asProvider ? "Belum ada titipan yang kamu ambil" : "Belum ada titipanmu"}</h2>
      <Link className="button button-primary" href="/">Jelajahi titipan <ArrowRight size={17} aria-hidden /></Link>
    </div> : <ul className={styles.orderRows}>
      {rows.slice(0, 20).map(order => <li key={order.id}><Link className={styles.orderRow} href={`/orders/${order.id}`}>
        <span className={styles.statusIcon}><Package size={22} aria-hidden /></span>
        <div className={styles.orderRowInfo}><strong>{order.title}</strong><p>{order.counterpartName}</p>
          <span className={styles.orderBadge} data-status={order.state}>{connectedOrderState(order.state)}</span></div>
        <ChevronRight size={20} aria-hidden />
      </Link></li>)}
    </ul>}
    {rows.length > 20 && last && <Link className="button button-secondary" href={ordersHref(asProvider, last.created_at, last.id)}>Muat lebih banyak</Link>}
  </section></PrivateListings>;
}
