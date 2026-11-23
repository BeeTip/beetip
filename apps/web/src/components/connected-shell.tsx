import type { ReactNode } from "react";
import { currentMember } from "../server/identity/client";
import { identityConfigured } from "../server/identity/config";
import { ConnectedNavigation } from "./connected-navigation";

export async function ConnectedShell({ children }: { children: ReactNode }) {
  let member = null;
  if (identityConfigured()) {
    try { member = await currentMember(); } catch {}
  }
  return <div className="app-shell connected-shell">
    <div className="app-body">
      <ConnectedNavigation signedIn={Boolean(member)} active={Boolean(member && member.status !== "suspended")} />
      <main id="main-content">{children}</main>
    </div>
  </div>;
}
