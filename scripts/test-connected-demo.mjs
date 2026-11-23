import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createRequire } from "node:module";
import { chromium, expect as playwrightExpect } from "@playwright/test";
import pg from "pg";
import { rehearseConnectedChatLoad } from "./connected-chat-load.mjs";

const workdir = process.env.BEETIP_TEST_LOCAL_STACK;
const origin = process.env.BEETIP_TEST_URL ?? "http://127.0.0.1:3196";
const loopbackHttp = /^http:\/\/127\.0\.0\.1:\d+$/;
assert(workdir && loopbackHttp.test(origin), "Set BEETIP_TEST_LOCAL_STACK to a disposable Supabase workdir and use a loopback app");
const config = readFileSync(resolve(workdir, "supabase/config.toml"), "utf8");
const projectId = config.match(/^project_id\s*=\s*"([^"]+)"/m)?.[1];
assert(projectId && projectId !== "beetip", "Give the disposable Supabase stack a project ID distinct from beetip");
const stack = JSON.parse(execFileSync("supabase", ["status", "--workdir", workdir, "-o", "json"], {
  encoding: "utf8",
  stdio: ["ignore", "pipe", "pipe"],
}));
const db = new URL(stack.DB_URL);
assert(db.protocol === "postgresql:" && db.hostname === "127.0.0.1" && !db.search, "Use a disposable loopback database");
assert(loopbackHttp.test(stack.API_URL) && stack.PUBLISHABLE_KEY && stack.SECRET_KEY, "Use the local Supabase API and its local keys");

const require = createRequire(new URL("../apps/web/package.json", import.meta.url));
const { createClient } = require("@supabase/supabase-js");
const auth = { persistSession: false, autoRefreshToken: false };
const admin = createClient(stack.API_URL, stack.SECRET_KEY, { auth });
const sql = new pg.Client({ connectionString: db.href, connectionTimeoutMillis: 5000, statement_timeout: 10000 });
const expect = playwrightExpect.configure({ timeout: 10000 });
const run = randomUUID().slice(0, 8);

const shop = "Toko Contoh";
const item = "Nasi ayam contoh";
const destination = `Lobi latihan ${run}`;
let browser;

async function actor(role) {
  const email = `connected-demo-${role}-${run}@example.invalid`;
  const password = randomBytes(24).toString("base64url");
  const { data, error } = await admin.auth.admin.createUser({
    email, password, email_confirm: true, user_metadata: { display_name: `Penguji ${role}` },
  });
  assert.ifError(error);
  assert(data.user.email_confirmed_at, `${role} email was not confirmed`);
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: "block",
  });
  await context.route("**/*", route => {
    const target = new URL(route.request().url()).origin;
    return target === origin || target === stack.API_URL ? route.continue() : route.abort();
  });
  const page = await context.newPage();
  page.on("pageerror", error => console.error(`Browser error (${role}): ${error.message}`));
  page.setDefaultTimeout(10000);
  await page.goto(`${origin}/login`);
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Kata sandi", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Masuk", exact: true }).click();
  await page.waitForURL("**/account");
  assert.equal(await page.evaluate(() => window.innerWidth), 390);
  return { id: data.user.id, email, password, page, context };
}

async function assertOrdinary(actors) {
  const result = await sql.query("select member_id from private.booth_members where member_id = any($1::uuid[])", [
    actors.map(({ id }) => id),
  ]);
  assert.deepEqual(result.rows, [], "Test accounts must remain outside the booth allowlist");
}

async function publish(page, title, kind) {
  await page.goto(`${origin}/`);
  await page.getByRole("link", { name: "Buat listing", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Buat listing", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Buat listing", exact: true })).toHaveCount(0);
  await page.getByRole("combobox", { name: "Jenis listing" }).selectOption(kind);
  await page.getByLabel("Judul", { exact: true }).fill(title);
  await page.getByLabel("Tempat belanja").fill(shop);
  await page.getByLabel("Nama barang 1", { exact: true }).fill(item);
  await page.getByLabel("Jumlah 1", { exact: true }).fill("1");
  await page.getByLabel("Batas harga satuan (Rp) 1", { exact: true }).fill("25000");
  await page.getByLabel("Alamat tujuan").fill(destination);
  await page.getByRole("button", { name: "Terbitkan listing" }).click();
  await expect(page.getByRole("heading", { name: "Listing tersimpan" })).toBeVisible();
  const href = await page.getByRole("link", { name: "Lihat listing", exact: true }).getAttribute("href");
  assert.match(href, /^\/listings\/[0-9a-f-]{36}$/);
  return href;
}

function observeChat({ page, id }) {
  const topic = `realtime:member:${id}`;
  const wireOrigin = stack.API_URL.replace(/^http:/, "ws:");
  let joined = false;
  let navigations = 0;
  const hints = [];
  page.on("websocket", socket => {
    const url = new URL(socket.url());
    if (url.origin !== wireOrigin || url.pathname !== "/realtime/v1/websocket") return;
    socket.on("framereceived", ({ payload }) => {
      if (Buffer.isBuffer(payload)) {
        // Realtime v2 encodes server broadcasts as binary frames with sized topic, event and metadata fields.
        const [kind, topicSize, eventSize, metadataSize, encoding] = payload;
        if (kind !== 4 || encoding !== 1) return;
        const topicEnd = 5 + topicSize;
        const eventEnd = topicEnd + eventSize;
        if (payload.toString("utf8", 5, topicEnd) === topic && payload.toString("utf8", topicEnd, eventEnd) === "refresh") {
          hints.push(JSON.parse(payload.toString("utf8", eventEnd + metadataSize)));
        }
        return;
      }
      const frame = JSON.parse(payload);
      const message = Array.isArray(frame) ? { topic: frame[2], event: frame[3], payload: frame[4] } : frame;
      if (message.topic !== topic) return;
      if (message.event === "phx_reply" && message.payload.status === "ok") joined = true;
      if (message.event === "broadcast" && message.payload.event === "refresh") hints.push(message.payload.payload);
    });
  });
  return {
    hints,
    async open() {
      await page.getByRole("main").getByRole("link", { name: "Chat", exact: true }).click();
      await page.waitForURL("**/chat/*");
      await expect(page.getByRole("heading", { name: "Mulai percakapan" })).toBeVisible();
      await expect.poll(() => joined, { message: `Realtime subscription for ${topic}` }).toBe(true);
      page.on("framenavigated", frame => { if (frame === page.mainFrame()) navigations++; });
    },
    assertNoNavigation() {
      assert.equal(navigations, 0, "Chat must deliver without navigation or reload");
    },
  };
}

async function denyPrivateAccess(outsider, provider, orderId) {
  for (const path of [`orders?id=${orderId}`, `chat?order=${orderId}`]) {
    const result = await outsider.context.request.get(`${origin}/api/identity/${path}`, { maxRedirects: 0 });
    assert.equal(result.status(), 403, `Unrelated member could read ${path}: ${await result.text()}`);
    assert.match(result.headers()["cache-control"], /private, no-store/);
  }
  const client = createClient(stack.API_URL, stack.PUBLISHABLE_KEY, { auth });
  assert.ifError((await client.auth.signInWithPassword({ email: outsider.email, password: outsider.password })).error);
  const channel = client.channel(`member:${provider.id}`, { config: { private: true } })
    .on("broadcast", { event: "refresh" }, () => {});
  try {
    const status = await new Promise(resolve => channel.subscribe(resolve, 10000));
    assert.equal(status, "CHANNEL_ERROR", "Realtime must deny an unrelated member's authenticated subscription");
  } finally {
    await client.removeAllChannels();
    client.realtime.disconnect();
  }
}

async function sendMessage(sender, recipient, wire, body) {
  const hintCount = wire.hints.length;
  await sender.getByRole("textbox", { name: "Tulis pesan", exact: true }).fill(body);
  await sender.getByRole("button", { name: "Kirim pesan", exact: true }).click();
  await expect.poll(() => wire.hints.length, { message: "Recipient received a private Realtime refresh" }).toBeGreaterThan(hintCount);
  const message = recipient.getByRole("list", { name: "Pesan", exact: true }).getByRole("listitem").filter({ hasText: body });
  await expect(message).toBeVisible();
  for (const hint of wire.hints.slice(hintCount)) {
    assert.deepEqual(Object.keys(hint), ["id"]);
    assert.match(hint.id, /^[0-9a-f-]{36}$/);
  }
}

async function finishPurchase(provider, customer, name) {
  const purchase = page => page.getByRole("region", { name: "Progres belanja" });
  await purchase(provider).getByRole("button", { name: `Catat ${name} dibeli` }).click();
  await purchase(provider).getByLabel("Jumlah dibeli").fill("1");
  await purchase(provider).getByLabel("Total harga (Rp)").fill("20000");
  await purchase(provider).getByRole("button", { name: "Simpan barang dibeli" }).click();
  await purchase(provider).getByRole("button", { name: "Selesaikan belanja" }).click();

  const handover = page => page.getByRole("region", { name: "Serah terima pesanan" });
  await handover(provider).getByRole("button", { name: "Mulai pengantaran" }).click();
  const codeInput = handover(provider).getByLabel("Kode serah terima", { exact: true });
  await expect(codeInput).toBeVisible();
  await handover(customer).getByRole("checkbox", { name: "Saya sudah memeriksa jumlah dan kondisi barang" }).check();
  await handover(customer).getByRole("button", { name: "Buat kode serah terima" }).click();
  const code = handover(customer).getByText("Kode cadangan", { exact: false }).locator("strong");
  await expect(code).toHaveText(/\S+/);
  await codeInput.fill(await code.innerText());
  await handover(provider).getByRole("button", { name: "Konfirmasi serah terima" }).click();
  await customer.waitForURL("**/orders/*?bagian=nilai");
  await expect(customer.getByRole("heading", { name: "Penilaian pesanan", exact: true })).toBeVisible();
  await customer.getByRole("radio", { name: /5 bintang/ }).check();
  await customer.getByLabel("Masukan pribadi", { exact: false }).fill("Pesanan sampai dengan baik.");
  await customer.getByRole("button", { name: "Kirim penilaian" }).click();
  await expect(customer.getByText(/Penilaian terkirim/)).toBeVisible();
}

async function openOrder({ kind, owner, taker, title, pause = false }) {
  const listing = await publish(owner.page, title, kind);
  await taker.page.goto(`${origin}/`);
  await taker.page.getByLabel("Cari listing").fill(title);
  await taker.page.getByLabel("Cari listing").press("Enter");
  const card = taker.page.getByRole("article").filter({ has: taker.page.getByRole("heading", { name: title, exact: true }) });
  const detail = card.getByRole("link", { name: "Lihat detail" });
  await expect(detail).toHaveAttribute("href", listing);
  await detail.click();
  await expect(taker.page.getByRole("heading", { name: title, exact: true })).toBeVisible();
  await expect(taker.page.getByText(destination, { exact: true })).toHaveCount(0);
  const orderButton = taker.page.getByRole("button", { name: kind === "trip" ? "Pesan titipan" : "Ambil titipan", exact: true });
  if (pause) await withIncidentPause(() => expectPausedWrite(taker.page, "/api/identity/orders", orderButton));
  await orderButton.click();
  await taker.page.waitForURL("**/orders/*");
  const orderPath = new URL(taker.page.url()).pathname;
  const ordersHref = kind === "trip" ? "/account/orders?sebagai=jastiper" : "/account/orders";
  await owner.page.goto(`${origin}${ordersHref}`);
  const order = owner.page.getByRole("link", { name: new RegExp(title) });
  await expect(order).toHaveAttribute("href", orderPath);
  await order.click();
  for (const { page } of [owner, taker]) {
    await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
    await expect(page.getByText(destination, { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Perbarui status" })).toHaveCount(0);
  }
  return orderPath;
}

async function checkout(provider, customer, pause = false) {
  const payment = customer.getByRole("button", { name: "Simulasikan pembayaran", exact: true });
  await expect(payment).toBeVisible();
  await expect(provider.getByRole("button", { name: "Simulasikan pembayaran" })).toHaveCount(0);
  if (pause) await withIncidentPause(() => expectPausedWrite(customer, "/api/identity/orders/demo-payment", payment));
  await payment.click();
  await expect(provider.getByRole("button", { name: `Catat ${item} dibeli` })).toBeVisible();
  await expect(payment).toHaveCount(0);
}

async function replaceItem(provider, customer) {
  const replacement = "Nasi ayam pengganti";
  await provider.getByRole("link", { name: /Laporkan.*barang/i }).click();
  await provider.getByLabel("Barang yang bermasalah").selectOption("0");
  await provider.getByRole("radio", { name: "Ganti barang" }).check();
  await provider.getByLabel("Nama barang pengganti").fill(replacement);
  await provider.getByLabel("Harga per barang (Rp)").fill("30000");
  await provider.getByLabel("Alasan perubahan").fill("Barang awal habis di toko.");
  await provider.getByRole("button", { name: "Kirim ke pelanggan" }).click();
  await customer.locator('a[href$="?bagian=barang"]').click();
  await expect(customer.getByText(replacement, { exact: false }).first()).toBeVisible();
  await customer.getByRole("button", { name: "Setujui perubahan" }).click();
  await provider.getByRole("link", { name: "Detail pesanan" }).click();
  await customer.getByRole("link", { name: "Detail pesanan" }).click();
  await expect(provider.getByRole("button", { name: `Catat ${replacement} dibeli` })).toBeVisible();
  return replacement;
}

async function withIncidentPause(check) {
  await sql.query("insert into private.demo_incident_pause default values");
  try {
    await check();
  } finally {
    await sql.query("delete from private.demo_incident_pause");
  }
}

async function expectPausedWrite(page, path, button) {
  const response = page.waitForResponse(response =>
    new URL(response.url()).pathname === path && response.request().method() === "POST");
  await button.click();
  assert.equal((await response).status(), 503);
  await expect(page.getByRole("alert").filter({ hasText: "sedang dijeda" })).toBeVisible();
}

try {
  await sql.connect();
  const migrations = readdirSync(new URL("../supabase/migrations/", import.meta.url))
    .filter(name => /^\d+_.+\.sql$/.test(name))
    .map(name => name.split("_")[0]).sort();
  const applied = await sql.query("select version from supabase_migrations.schema_migrations order by version");
  assert.deepEqual(applied.rows.map(row => row.version), migrations, "Disposable stack migration history differs from checkout");
  browser = await chromium.launch({ executablePath: process.env.BEETIP_BROWSER_EXECUTABLE });
  const provider = await actor("provider");
  const customer = await actor("customer");
  const outsider = await actor("outsider");
  await assertOrdinary([provider, customer, outsider]);
  console.log("PASS three confirmed ordinary accounts signed in at 390px");

  const title = `Jastip uji ${run}`;
  const orderPath = await openOrder({ kind: "trip", owner: provider, taker: customer, title, pause: true });
  const orderId = orderPath.split("/").at(-1);
  const retired = await customer.context.request.get(`${origin}/account/offers?listing=${orderId}`);
  assert.match(await retired.text(), /Halaman tidak ditemukan/);
  const retiredApi = await customer.context.request.get(`${origin}/api/identity/offers`);
  assert.match(await retiredApi.text(), /Halaman tidak ditemukan/);
  await provider.page.getByRole("link", { name: "Notifikasi" }).click();
  await expect(provider.page.getByRole("heading", { name: "Notifikasi", exact: true })).toBeVisible();
  await provider.page.getByRole("button", { name: /^Pesanan Pesanan baru dibuat/ }).click();
  await provider.page.waitForURL(`**${orderPath}`);
  console.log("PASS customer ordered from a published trip; provider found it under Saya Ambil");

  await denyPrivateAccess(outsider, provider, orderId);
  const providerWire = observeChat(provider);
  const customerWire = observeChat(customer);
  await Promise.all([providerWire.open(), customerWire.open()]);
  await expect(provider.page.getByRole("heading", { name: "Penguji customer", exact: true })).toBeVisible();
  await expect(customer.page.getByRole("heading", { name: "Penguji provider", exact: true })).toBeVisible();
  await sendMessage(customer.page, provider.page, providerWire, `Tolong pisahkan sambal ${run}`);
  await sendMessage(provider.page, customer.page, customerWire, `Sambal saya pisahkan ${run}`);
  providerWire.assertNoNavigation();
  customerWire.assertNoNavigation();
  await provider.page.getByRole("link", { name: "Kembali ke daftar chat" }).click();
  await expect(provider.page.getByRole("link", { name: /Penguji customer/ })).toHaveAttribute("href", `/chat/${orderId}`);
  await provider.page.getByRole("link", { name: /Penguji customer/ }).click();
  console.log("PASS named inbox and private two-way Realtime chat without reload");

  for (const { page } of [provider, customer]) {
    await page.getByRole("link", { name: "Lihat pesanan" }).click();
    await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
  }
  await checkout(provider.page, customer.page, true);
  const replacement = await replaceItem(provider.page, customer.page);
  await finishPurchase(provider.page, customer.page, replacement);
  console.log("PASS trip checkout, higher-priced replacement, progress, handover, and rating");

  const requestTitle = `Titip uji ${run}`;
  await openOrder({ kind: "request", owner: customer, taker: provider, title: requestTitle });
  await customer.page.goto(`${origin}/account/listings`);
  await expect(customer.page.getByRole("article").filter({ hasText: requestTitle }).getByText("Sudah diambil")).toBeVisible();
  await customer.page.getByRole("navigation", { name: "Navigasi seluler" }).getByRole("link", { name: "Pesanan" }).click();
  await customer.page.getByRole("link", { name: new RegExp(requestTitle) }).click();
  await checkout(provider.page, customer.page);
  await finishPurchase(provider.page, customer.page, item);
  console.log("PASS provider took a published request; customer completed checkout through rating");

  await openOrder({ kind: "request", owner: customer, taker: provider, title: `Batal uji ${run}` });
  await expect(customer.page.getByLabel("Alasan pembatalan")).toHaveCount(0);
  await customer.page.getByRole("link", { name: "Ajukan pembatalan" }).click();
  await customer.page.getByLabel("Alasan pembatalan").fill("Saya sudah tidak membutuhkan titipan ini.");
  await customer.page.getByRole("button", { name: "Ajukan pembatalan" }).click();
  await expect(provider.page.getByRole("link", { name: "Lihat pembatalan" })).toBeVisible();
  await expect(customer.page).toHaveURL(/\?bagian=batal$/);
  console.log("PASS cancellation is submitted on its own screen and reflected in the other session");

  await customer.page.goto(`${origin}/account`);
  await customer.page.getByRole("link", { name: "Permintaan data pribadi" }).click();
  await customer.page.getByLabel("Jenis permintaan").selectOption("deletion");
  const privacyRequest = customer.page.waitForResponse(response =>
    new URL(response.url()).pathname === "/api/identity/support" && response.request().method() === "POST");
  await customer.page.getByRole("button", { name: "Kirim permintaan" }).click();
  const filed = await privacyRequest;
  assert.equal(filed.status(), 200);
  const { conversationId } = await filed.json();
  assert.match(conversationId, /^[0-9a-f-]{36}$/);
  await expect(customer.page.getByText("Permintaan penghapusan data pribadi.")).toBeVisible();
  const unrelated = await outsider.context.request.get(`${origin}/api/identity/support?case=${conversationId}`);
  assert.equal(unrelated.status(), 403);
  console.log("PASS data request creates a private account support case and denies unrelated sessions");
  await assertOrdinary([provider, customer, outsider]);
  const load = await rehearseConnectedChatLoad({ admin, origin, sql });
  assert.equal(load.members, 50);
  assert.equal(load.sessions, 20);
  assert.equal(load.orders, 10);
  assert.equal(load.acknowledgments, 60);
  assert.equal(load.durableMessages, 60);
  assert.equal(load.inAppIntents, 60);
  assert(load.p95Ms <= 2000, `Chat send p95 ${load.p95Ms} ms exceeded 2000 ms`);
  console.log(`PASS connected load ${JSON.stringify(load)}`);
  console.log("PASS connected synthetic demo");
} finally {
  try {
    await browser?.close();
  } finally {
    await sql.end();
  }
}
