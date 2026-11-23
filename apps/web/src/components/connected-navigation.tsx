"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bell, Compass, Hexagon, LayoutList, MessageCircle, Package, Plus, UserRound } from "lucide-react";
import styles from "./connected-navigation.module.css";

export function ConnectedNavigation({ signedIn, active }: { signedIn: boolean; active: boolean }) {
  const pathname = usePathname();
  const overview = pathname === "/" || /^\/listings\/(?!new$)/.test(pathname);
  const orders = pathname === "/account/orders" || pathname.startsWith("/orders/");
  const chat = pathname === "/chat" || pathname.startsWith("/chat/");
  const notices = pathname === "/account/notifications";
  const listings = pathname === "/account/listings" || pathname === "/listings/new";
  const account = pathname === "/account" || ["/login", "/support", "/account/affiliation"].includes(pathname);
  return <>
    <header className={styles.header}>
      <div className={styles.inner}>
        <Link className="brand" href="/" aria-label="BeeTip, beranda"><Hexagon fill="currentColor" size={23} aria-hidden="true" />BEETIP<span className="brand-dot">.</span></Link>
        <nav aria-label="Navigasi utama" className={styles.primary}>
          <Link href="/" aria-current={overview ? "page" : undefined}><Compass size={19} aria-hidden="true" />Jelajahi</Link>
          {active && <>
            <Link href="/account/orders" aria-current={orders ? "page" : undefined}><Package size={19} aria-hidden="true" />Pesanan</Link>
            <Link href="/chat" aria-current={chat ? "page" : undefined}><MessageCircle size={19} aria-hidden="true" />Chat</Link>
            <Link href="/account/listings" aria-current={listings ? "page" : undefined}><LayoutList size={19} aria-hidden="true" />Listing Saya</Link>
          </>}
        </nav>
        <div className={styles.actions}>
          {active && <Link className={`button button-primary ${styles.create}`} href="/listings/new"><Plus size={18} aria-hidden="true" />Buat Listing</Link>}
          {active && <Link className={styles.icon} href="/account/notifications" aria-label="Notifikasi" aria-current={notices ? "page" : undefined}><Bell size={21} aria-hidden="true" /></Link>}
          {signedIn
            ? <Link className={`${styles.icon} ${styles.account}`} href="/account" aria-label="Akun" aria-current={account ? "page" : undefined}><UserRound size={21} aria-hidden="true" /></Link>
            : <Link className="button button-secondary" href="/login">Masuk</Link>}
        </div>
      </div>
    </header>
    <nav className={styles.bottom} aria-label="Navigasi seluler">
      <Link href="/" aria-current={overview ? "page" : undefined}><Compass size={21} aria-hidden="true" />Jelajahi</Link>
      {active && <>
        <Link href="/account/orders" aria-current={orders ? "page" : undefined}><Package size={21} aria-hidden="true" />Pesanan</Link>
        <Link href="/chat" aria-current={chat ? "page" : undefined}><MessageCircle size={21} aria-hidden="true" />Chat</Link>
        <Link href="/account/listings" aria-current={listings ? "page" : undefined}><LayoutList size={21} aria-hidden="true" />Listing Saya</Link>
      </>}
      <Link href={signedIn ? "/account" : "/login"} aria-current={account ? "page" : undefined}><UserRound size={21} aria-hidden="true" />{signedIn ? "Akun" : "Masuk"}</Link>
    </nav>
  </>;
}
