require("dotenv").config();
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const express = require("express");
const cookieParser = require("cookie-parser");
const rateLimit = require("express-rate-limit");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { db, DATA_DIR, ready } = require("./db");
const pay = require("./integrations");

const PORT = Number(process.env.PORT) || 3000;
const WHATSAPP_NUMBER = (process.env.WHATSAPP_NUMBER || "919019934781").replace(/\D/g, "");
const RESTAURANT = "Verru Dhaba";
const REQUIRE_LOGIN = String(process.env.REQUIRE_CUSTOMER_LOGIN).toLowerCase() === "true";
const COOKIE_SECURE = String(process.env.COOKIE_SECURE).toLowerCase() === "true";
const COOKIE_NAME = "vd_token";

// ---------- secret ----------
function loadSecret() {
  if (process.env.JWT_SECRET) return process.env.JWT_SECRET;
  const file = path.join(DATA_DIR, "secret.key");
  if (fs.existsSync(file)) return fs.readFileSync(file, "utf8").trim();
  const s = crypto.randomBytes(48).toString("hex");
  fs.writeFileSync(file, s, { mode: 0o600 });
  return s;
}
const SECRET = loadSecret();

const app = express();
// Express 4 does not catch errors from async routes, so they are passed on to the error handler here
for (const m of ["get", "post", "patch", "put", "delete"]) {
  const orig = app[m].bind(app);
  app[m] = (p, ...hs) =>
    orig(p, ...hs.map((h) => (typeof h === "function" && h.constructor.name === "AsyncFunction" ? (req, res, next) => h(req, res, next).catch(next) : h)));
}
if (process.env.TRUST_PROXY) app.set("trust proxy", Number(process.env.TRUST_PROXY) || 1);
app.disable("x-powered-by");
// the raw bytes are kept for the payment webhook, whose signature is checked against them
app.use(express.json({ limit: "50kb", verify: (req, _res, buf) => { if (req.originalUrl === "/api/pay/webhook") req.rawBody = buf; } }));
app.use(cookieParser());
app.use((req, res, next) => {
  res.set({
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "same-origin",
  });
  next();
});

// ---------- helpers ----------
const money = (n) => "₹" + Number(n).toLocaleString("en-IN");
const bad = (res, msg, code = 400) => res.status(code).json({ error: msg });
const str = (v, max) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const isInt = (v) => Number.isInteger(v);

function normPhone(v) {
  let d = String(v || "").replace(/\D/g, "");
  if (d.length === 12 && d.startsWith("91")) d = d.slice(2);
  return /^\d{10}$/.test(d) ? d : null;
}

function publicUser(u) {
  return { id: u.id, name: u.name, identifier: u.identifier, role: u.role };
}

function setLogin(res, user) {
  const hours = user.role === "admin" ? 12 : 24 * 14;
  const token = jwt.sign({ uid: user.id }, SECRET, { expiresIn: hours + "h" });
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: COOKIE_SECURE,
    maxAge: hours * 3600 * 1000,
    path: "/",
  });
}

// attach req.user if a valid cookie is present
async function attachUser(req, _res, next) {
  const token = req.cookies[COOKIE_NAME];
  if (token) {
    let uid = null;
    try {
      uid = jwt.verify(token, SECRET).uid;
    } catch (_) {
      /* expired or invalid: treat as logged out */
    }
    if (uid) {
      try {
        const u = await db.get("SELECT id, name, identifier, role FROM users WHERE id = ?", [uid]);
        if (u) req.user = u;
      } catch (e) {
        console.error("Could not look up the logged-in user:", e.message);
      }
    }
  }
  next();
}
app.use(attachUser);

const requireAuth = (req, res, next) => (req.user ? next() : bad(res, "Please log in", 401));
const requireAdmin = (req, res, next) => {
  if (!req.user) return bad(res, "Please log in", 401);
  if (req.user.role !== "admin") return bad(res, "Admins only", 403);
  next();
};

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 25,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many attempts. Try again in a few minutes." },
});
const orderLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many orders from this device. Please wait a few minutes." },
});

// ---------- settings (editable in the dashboard) ----------
const TZ_MIN = Number(process.env.TZ_OFFSET_MIN) || 330; // India = +5:30
async function getSettings() {
  const s = Object.fromEntries((await db.all("SELECT key, value FROM settings")).map((r) => [r.key, r.value]));
  const restaurant = s.restaurant || RESTAURANT;
  return {
    restaurant,
    whatsapp: s.whatsapp || WHATSAPP_NUMBER,
    upi_id: s.upi_id !== undefined ? s.upi_id : process.env.UPI_ID || "",
    upi_name: s.upi_name || restaurant,
  };
}
async function setSetting(k, v) {
  await db.run("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [k, v]);
}

// ---------- config ----------
app.get("/api/config", async (_req, res) => {
  const s = await getSettings();
  res.json({
    restaurant: s.restaurant,
    requireLogin: REQUIRE_LOGIN,
    otp: { testMode: OTP_TEST_MODE },
    payments: { cash: true, upi: !!s.upi_id, upiId: s.upi_id, upiName: s.upi_name, online: pay.RAZORPAY_ON() },
    autoWhatsApp: pay.WHATSAPP_API_ON(),
  });
});

// ---------- auth ----------
app.post("/api/auth/signup", authLimiter, async (req, res) => {
  const name = str(req.body.name, 60);
  const phone = normPhone(req.body.phone);
  const password = typeof req.body.password === "string" ? req.body.password : "";
  if (name.length < 2) return bad(res, "Please enter your name");
  if (!phone) return bad(res, "Enter a valid 10-digit mobile number");
  if (password.length < 6 || password.length > 100) return bad(res, "Password must be at least 6 characters");
  if (await db.get("SELECT 1 FROM users WHERE identifier = ?", [phone])) {
    return bad(res, "This number is already registered. Please log in.", 409);
  }
  const id = await db.insert("INSERT INTO users (name, identifier, password_hash, role) VALUES (?, ?, ?, 'customer')", [
    name,
    phone,
    bcrypt.hashSync(password, 10),
  ]);
  const user = await db.get("SELECT id, name, identifier, role FROM users WHERE id = ?", [id]);
  setLogin(res, user);
  res.status(201).json({ user: publicUser(user) });
});

app.post("/api/auth/login", authLimiter, async (req, res) => {
  const raw = str(req.body.identifier, 40);
  const password = typeof req.body.password === "string" ? req.body.password : "";
  if (!raw || !password) return bad(res, "Enter your mobile number (or admin username) and password");
  // customers log in with phone, the owner with a username
  const ident = normPhone(raw) || raw.toLowerCase();
  const row = await db.get("SELECT * FROM users WHERE identifier = ?", [ident]);
  // compare even when the user is missing, so response time doesn't reveal which numbers exist
  const hash = row ? row.password_hash : "$2a$10$invalidinvalidinvalidinvalidinvalidinvalidinvalidinv";
  const ok = bcrypt.compareSync(password, hash);
  if (!row || !ok) return bad(res, "Wrong number or password", 401);
  setLogin(res, row);
  res.json({ user: publicUser(row) });
});


// ---------- OTP login (mobile number) ----------
// SMS_PROVIDER = msg91 | fast2sms | twilio  -> real SMS.  Empty -> TEST MODE: the code is printed in this
// window and shown on the login page, so you can try everything without an SMS account.
const SMS_PROVIDER = (process.env.SMS_PROVIDER || "").toLowerCase();
const OTP_TEST_MODE = !SMS_PROVIDER && String(process.env.OTP_SHOW_ON_SCREEN).toLowerCase() !== "false";
const OTP_TTL_MS = 5 * 60 * 1000;
const OTP_RESEND_MS = 30 * 1000;
const OTP_MAX_TRIES = 5;
const OTP_MAX_PER_HOUR = 6;
if (!SMS_PROVIDER) {
  console.warn("OTP: no SMS_PROVIDER set -> TEST MODE (codes are shown on screen). Set SMS_PROVIDER before real customers use it.");
}

const otpHash = (phone, code) => crypto.createHmac("sha256", SECRET).update(phone + ":" + code).digest("hex");

async function sendSms(phone, code) {
  const text = `${code} is your ${(await getSettings()).restaurant} login code. Valid for 5 minutes. Do not share it.`;
  if (SMS_PROVIDER === "msg91") return pay.sendMsg91Otp(phone, code);
  if (SMS_PROVIDER === "fast2sms") {
    const r = await fetch("https://www.fast2sms.com/dev/bulkV2", {
      method: "POST",
      headers: { authorization: process.env.FAST2SMS_KEY || "", "Content-Type": "application/json" },
      body: JSON.stringify({ route: "otp", variables_values: code, numbers: phone }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.return !== true) throw new Error("Fast2SMS: " + (j.message || r.status));
    return;
  }
  if (SMS_PROVIDER === "twilio") {
    const sid = process.env.TWILIO_SID || "", tok = process.env.TWILIO_TOKEN || "";
    const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
      method: "POST",
      headers: {
        Authorization: "Basic " + Buffer.from(sid + ":" + tok).toString("base64"),
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ To: "+91" + phone, From: process.env.TWILIO_FROM || "", Body: text }).toString(),
    });
    if (!r.ok) throw new Error("Twilio: HTTP " + r.status);
    return;
  }
  throw new Error("Unknown SMS_PROVIDER");
}

const otpIpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many attempts. Try again in a few minutes." },
});

app.post("/api/auth/otp/send", otpIpLimiter, async (req, res) => {
  const phone = normPhone(req.body.phone);
  if (!phone) return bad(res, "Enter a valid 10-digit mobile number");
  const existing = await db.get("SELECT role FROM users WHERE identifier = ?", [phone]);
  if (existing && existing.role === "admin") return bad(res, "This account logs in with a password", 400);

  const now = Date.now();
  const prev = await db.get("SELECT * FROM otps WHERE phone = ?", [phone]);
  if (prev && now - prev.last_sent < OTP_RESEND_MS) {
    return bad(res, `Please wait ${Math.ceil((OTP_RESEND_MS - (now - prev.last_sent)) / 1000)}s before asking for a new code`, 429);
  }
  let hourStart = now, hourCount = 1;
  if (prev && now - prev.hour_start < 3600 * 1000) {
    if (prev.hour_count >= OTP_MAX_PER_HOUR) return bad(res, "Too many codes requested. Try again in an hour.", 429);
    hourStart = prev.hour_start;
    hourCount = prev.hour_count + 1;
  }

  const code = String(crypto.randomInt(0, 1000000)).padStart(6, "0");
  try {
    if (SMS_PROVIDER) await sendSms(phone, code);
    else console.log(`\n  OTP for ${phone}: ${code}   (test mode)\n`);
  } catch (e) {
    console.error("SMS failed:", e.message);
    return bad(res, "Could not send the SMS right now. Please try again.", 502);
  }
  await db.run(
    `INSERT INTO otps (phone, code_hash, expires_at, attempts, last_sent, hour_start, hour_count)
     VALUES (?, ?, ?, 0, ?, ?, ?)
     ON CONFLICT(phone) DO UPDATE SET code_hash = excluded.code_hash, expires_at = excluded.expires_at,
       attempts = 0, last_sent = excluded.last_sent, hour_start = excluded.hour_start, hour_count = excluded.hour_count`,
    [phone, otpHash(phone, code), now + OTP_TTL_MS, now, hourStart, hourCount]
  );
  res.json({ ok: true, resendIn: OTP_RESEND_MS / 1000, ...(OTP_TEST_MODE ? { testCode: code } : {}) });
});

app.post("/api/auth/otp/verify", otpIpLimiter, async (req, res) => {
  const phone = normPhone(req.body.phone);
  const code = str(req.body.code, 10).replace(/\D/g, "");
  if (!phone || code.length !== 6) return bad(res, "Enter the 6-digit code");
  const row = await db.get("SELECT * FROM otps WHERE phone = ?", [phone]);
  if (!row || Date.now() > row.expires_at) return bad(res, "This code has expired. Please ask for a new one.", 401);
  if (row.attempts >= OTP_MAX_TRIES) {
    await db.run("DELETE FROM otps WHERE phone = ?", [phone]);
    return bad(res, "Too many wrong tries. Please ask for a new code.", 429);
  }
  const ok = crypto.timingSafeEqual(Buffer.from(otpHash(phone, code)), Buffer.from(row.code_hash));
  if (!ok) {
    await db.run("UPDATE otps SET attempts = attempts + 1 WHERE phone = ?", [phone]);
    return bad(res, "Wrong code. Please check and try again.", 401);
  }
  await db.run("DELETE FROM otps WHERE phone = ?", [phone]);

  let user = await db.get("SELECT id, name, identifier, role FROM users WHERE identifier = ?", [phone]);
  if (user && user.role === "admin") return bad(res, "This account logs in with a password", 400);
  if (!user) {
    const name = str(req.body.name, 60) || "Guest " + phone.slice(-4);
    // OTP-only account: nobody knows this random password, so only OTP can open it
    const id = await db.insert("INSERT INTO users (name, identifier, password_hash, role) VALUES (?, ?, ?, 'customer')", [
      name,
      phone,
      bcrypt.hashSync(crypto.randomBytes(24).toString("hex"), 10),
    ]);
    user = await db.get("SELECT id, name, identifier, role FROM users WHERE id = ?", [id]);
  }
  setLogin(res, user);
  res.json({ user: publicUser(user) });
});

app.post("/api/auth/logout", async (_req, res) => {
  res.clearCookie(COOKIE_NAME, { path: "/" });
  res.json({ ok: true });
});

app.get("/api/auth/me", async (req, res) => {
  res.json({ user: req.user ? publicUser(req.user) : null });
});

// ---------- public menu ----------
async function loadMenu(includeUnavailable = true) {
  const cats = await db.all("SELECT id, name, emoji FROM categories ORDER BY position, id");
  const items = await db.all("SELECT id, category_id, name, description, price, veg, available FROM items ORDER BY position, id");
  return cats.map((c) => ({
    ...c,
    items: items
      .filter((i) => i.category_id === c.id && (includeUnavailable || i.available))
      .map((i) => ({ ...i, veg: !!i.veg, available: !!i.available })),
  }));
}

app.get("/api/menu", async (_req, res) => {
  res.set("Cache-Control", "no-store");
  // hide categories that have no items at all
  res.json({ categories: (await loadMenu(true)).filter((c) => c.items.length) });
});

// ---------- orders ----------
async function ordersWithItems(rows) {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const items = await db.all(
    `SELECT order_id, name, price, qty FROM order_items WHERE order_id IN (${ids.map(() => "?").join(",")}) ORDER BY id`,
    ids
  );
  return rows.map((r) => ({ ...r, items: items.filter((i) => i.order_id === r.id) }));
}

// checks the request and works out the total; returns { error } or { order }
async function readOrder(req) {
  const table = str(req.body.table, 4);
  if (!/^[A-Za-z0-9]{1,4}$/.test(table)) return { error: "Enter a valid table number" };
  const note = str(req.body.note, 200);

  if (!Array.isArray(req.body.items) || !req.body.items.length) return { error: "Your order is empty" };
  if (req.body.items.length > 60) return { error: "Too many different items in one order" };

  const wanted = new Map();
  for (const line of req.body.items) {
    const id = Number(line && line.id);
    const qty = Number(line && line.qty);
    if (!isInt(id) || !isInt(qty) || qty < 1 || qty > 50) return { error: "Invalid item in order" };
    wanted.set(id, (wanted.get(id) || 0) + qty);
  }

  const ids = [...wanted.keys()];
  const found = await db.all(`SELECT id, name, price, available FROM items WHERE id IN (${ids.map(() => "?").join(",")})`, ids);
  if (found.length !== ids.length) return { error: "Some items are no longer on the menu. Please refresh.", code: 409 };
  const soldOut = found.filter((i) => !i.available);
  if (soldOut.length) {
    return { error: "Sold out: " + soldOut.map((i) => i.name).join(", ") + ". Please remove and try again.", code: 409 };
  }

  // prices always come from the database, never from the browser
  let total = 0;
  const lines = found.map((i) => {
    const qty = wanted.get(i.id);
    total += i.price * qty;
    return { item_id: i.id, name: i.name, price: i.price, qty };
  });

  const customer = req.user && req.user.role === "customer" ? req.user.name : "";
  const phone = normPhone(req.body.phone) || (req.user && req.user.role === "customer" ? normPhone(req.user.identifier) : null) || "";
  return { order: { table, note, lines, total, customer, phone, user_id: req.user ? req.user.id : null } };
}

// call inside db.tx(); t is the transaction
async function insertOrder(t, o, method, payRef, prepaid) {
  // the account may have been removed while an online payment was in progress
  const userId = o.user_id && (await t.get("SELECT 1 AS ok FROM users WHERE id = ?", [o.user_id])) ? o.user_id : null;
  const oid = await t.insert(
    "INSERT INTO orders (table_no, user_id, customer, phone, note, total, payment_method, payment_ref, prepaid) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    [o.table, userId, o.customer, o.phone, o.note, o.total, method, payRef, prepaid ? 1 : 0]
  );
  for (const l of o.lines) {
    await t.run("INSERT INTO order_items (order_id, item_id, name, price, qty) VALUES (?, ?, ?, ?, ?)", [oid, l.item_id, l.name, l.price, l.qty]);
  }
  return oid;
}

// the wa.me link the customer can use when the server cannot send the message itself
async function waLink(orderId) {
  const S = await getSettings();
  const o = (await ordersWithItems(await db.all("SELECT * FROM orders WHERE id = ?", [orderId])))[0];
  const payText = o.prepaid ? "PAID online (ref " + o.payment_ref + ")"
    : o.payment_method === "upi" ? "UPI" + (o.payment_ref ? " (ref " + o.payment_ref + ")" : " (paid or paying now)")
    : "Cash at counter";
  const msg =
    `*New order #${o.id} - ${S.restaurant}*\n` +
    `Table: *${o.table_no}*\n` +
    (o.customer ? `Name: ${o.customer}\n` : "") +
    (o.phone ? `Phone: ${o.phone}\n` : "") +
    "\n" +
    o.items.map((l, n) => `${n + 1}. ${l.name} x ${l.qty} = ${money(l.price * l.qty)}`).join("\n") +
    `\n\n*Total: ${money(o.total)}*` +
    `\nPayment: ${payText}` +
    (o.note ? `\nNote: ${o.note}` : "");
  return `https://wa.me/${S.whatsapp}?text=${encodeURIComponent(msg)}`;
}

// sends the order to the owner; true if WhatsApp accepted it
async function notifyOwner(orderId) {
  if (!pay.WHATSAPP_API_ON()) return false;
  const o = (await ordersWithItems(await db.all("SELECT * FROM orders WHERE id = ?", [orderId])))[0];
  let ok = true;
  try {
    await pay.sendWhatsAppOrder((await getSettings()).whatsapp, o);
  } catch (e) {
    ok = false;
    console.error("Order #" + orderId + " - " + e.message);
  }
  await db.run("UPDATE orders SET wa_status = ? WHERE id = ?", [ok ? "sent" : "failed", orderId]);
  return ok;
}

const orderReply = async (id, total, sent) => ({ id, total, sent, waUrl: sent ? null : await waLink(id) });

app.post("/api/orders", orderLimiter, async (req, res, next) => {
  try {
    if (REQUIRE_LOGIN && !req.user) return bad(res, "Please log in to place an order", 401);
    const { order, error, code } = await readOrder(req);
    if (error) return bad(res, error, code);
    const method = str(req.body.payment_method, 10) || "cash";
    // with online payment switched on, UPI must go through /api/pay so that it is verified
    const manualUpi = method === "upi" && (await getSettings()).upi_id && !pay.RAZORPAY_ON();
    if (method !== "cash" && !manualUpi) return bad(res, "Choose a valid payment method");
    const payRef = method === "upi" ? str(req.body.payment_ref, 40).replace(/[^A-Za-z0-9 _.-]/g, "") : "";
    const orderId = await db.tx((t) => insertOrder(t, order, method, payRef, false));
    const sent = await notifyOwner(orderId);
    res.status(201).json(await orderReply(orderId, order.total, sent));
  } catch (e) { next(e); }
});

// ---------- online payment (Razorpay) ----------
app.post("/api/pay/start", orderLimiter, async (req, res, next) => {
  try {
    if (!pay.RAZORPAY_ON()) return bad(res, "Online payment is not set up", 404);
    if (REQUIRE_LOGIN && !req.user) return bad(res, "Please log in to place an order", 401);
    const { order, error, code } = await readOrder(req);
    if (error) return bad(res, error, code);
    if (order.total < 1) return bad(res, "Nothing to pay for this order");
    let rzId;
    try {
      rzId = await pay.razorpayCreateOrder(order.total);
    } catch (e) {
      console.error(e.message);
      return bad(res, "Could not start the payment. Please try again or choose cash.", 502);
    }
    await db.run("INSERT INTO checkouts (rz_order_id, payload) VALUES (?, ?)", [rzId, JSON.stringify(order)]);
    res.status(201).json({
      key: process.env.RAZORPAY_KEY_ID.trim(),
      orderId: rzId,
      amount: order.total * 100,
      name: (await getSettings()).restaurant,
      phone: order.phone,
    });
  } catch (e) { next(e); }
});

// turns a paid checkout into an order, exactly once (the browser and the webhook may both report it)
function finalizeCheckout(rzOrderId, paymentId) {
  return db.tx(async (t) => {
    // the row is locked, so the browser and the webhook cannot both create the order
    const c = await t.get("SELECT * FROM checkouts WHERE rz_order_id = ?" + db.forUpdate, [rzOrderId]);
    if (!c) return null;
    const o = JSON.parse(c.payload);
    if (c.order_id) return { id: c.order_id, total: o.total, fresh: false };
    const id = await insertOrder(t, o, "upi", paymentId, true);
    await t.run("UPDATE checkouts SET order_id = ?, rz_payment_id = ? WHERE rz_order_id = ?", [id, paymentId, rzOrderId]);
    return { id, total: o.total, fresh: true };
  });
}

app.post("/api/pay/verify", async (req, res, next) => {
  try {
    if (!pay.RAZORPAY_ON()) return bad(res, "Online payment is not set up", 404);
    const rzOrder = str(req.body.razorpay_order_id, 60);
    const rzPayment = str(req.body.razorpay_payment_id, 60);
    if (!rzOrder || !rzPayment || !pay.checkPaymentSignature(rzOrder, rzPayment, str(req.body.razorpay_signature, 128))) {
      return bad(res, "Payment could not be verified. Please show your payment at the counter.", 400);
    }
    const done = await finalizeCheckout(rzOrder, rzPayment);
    if (!done) return bad(res, "Order not found. Please show your payment at the counter.", 404);
    const sent = done.fresh
      ? await notifyOwner(done.id)
      : (await db.get("SELECT wa_status FROM orders WHERE id = ?", [done.id]))?.wa_status !== "failed" && pay.WHATSAPP_API_ON();
    res.json(await orderReply(done.id, done.total, sent));
  } catch (e) { next(e); }
});

// Razorpay calls this even if the customer closes the page right after paying
app.post("/api/pay/webhook", async (req, res) => {
  if (!pay.checkWebhookSignature(req.rawBody, req.get("x-razorpay-signature") || "")) return bad(res, "Bad signature", 400);
  if (req.body.event === "order.paid") {
    const o = req.body.payload?.order?.entity, p = req.body.payload?.payment?.entity;
    const done = o && p ? await finalizeCheckout(o.id, p.id) : null;
    if (done && done.fresh) notifyOwner(done.id).catch((e) => console.error(e));
    if (!done) console.error("Paid online but no matching checkout: " + (o && o.id));
  }
  res.json({ ok: true });
});

app.get("/api/my-orders", requireAuth, async (req, res) => {
  const rows = await db.all(
    "SELECT id, table_no, note, total, status, payment_method, prepaid, created_at FROM orders WHERE user_id = ? ORDER BY id DESC LIMIT 30",
    [req.user.id]
  );
  res.json({ orders: await ordersWithItems(rows) });
});

// ---------- admin: orders ----------
const STATUSES = ["new", "preparing", "served", "paid", "cancelled"];

app.get("/api/admin/orders", requireAdmin, async (req, res) => {
  const view = req.query.view === "closed" ? "closed" : "active";
  const where = view === "closed" ? "status IN ('paid','cancelled')" : "status IN ('new','preparing','served')";
  const order = view === "closed" ? "id DESC LIMIT 100" : "id ASC";
  const rows = await db.all(
    `SELECT id, table_no, customer, phone, note, total, status, payment_method, payment_ref, prepaid, wa_status, created_at, updated_at FROM orders WHERE ${where} ORDER BY ${order}`
  );
  const counts = await db.all("SELECT status, COUNT(*) AS n FROM orders GROUP BY status");
  res.set("Cache-Control", "no-store");
  res.json({ orders: await ordersWithItems(rows), counts: Object.fromEntries(counts.map((c) => [c.status, c.n])) });
});

app.patch("/api/admin/orders/:id", requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  const status = str(req.body.status, 20);
  if (!isInt(id) || !STATUSES.includes(status)) return bad(res, "Invalid status");
  const r = await db.run("UPDATE orders SET status = ?, updated_at = ? WHERE id = ?", [status, db.now(), id]);
  if (!r.changes) return bad(res, "Order not found", 404);
  res.json({ ok: true });
});

// ---------- admin: payments (UPI / cash transactions) ----------
app.get("/api/admin/payments", requireAdmin, async (req, res) => {
  const m = ["upi", "cash"].includes(req.query.method) ? req.query.method : "";
  const rows = await db.all(
    `SELECT id, table_no, customer, phone, total, status, payment_method, payment_ref, prepaid, created_at FROM orders
     WHERE status != 'cancelled' ${m ? "AND payment_method = ?" : ""} ORDER BY id DESC LIMIT 200`,
    m ? [m] : []
  );
  const summary = await db.all(
    `SELECT payment_method AS method, COUNT(*) AS n,
      COALESCE(SUM(CASE WHEN status = 'paid' OR prepaid = 1 THEN total END), 0) AS received,
      COALESCE(SUM(CASE WHEN status != 'paid' AND prepaid = 0 THEN total END), 0) AS pending
     FROM orders WHERE status != 'cancelled' GROUP BY payment_method`
  );
  res.set("Cache-Control", "no-store");
  res.json({ rows, summary });
});

// ---------- admin: overview, customers, settings, export ----------
app.get("/api/admin/stats", requireAdmin, async (_req, res) => {
  const one = (sql, p) => db.get(sql, p);
  const DAY = 86400000;
  // dates are worked out in JavaScript so the same code runs on SQLite and PostgreSQL
  const localDate = (ms) => new Date(ms + TZ_MIN * 60000).toISOString().slice(0, 10);
  const recent = await db.all("SELECT created_at, total, status, prepaid FROM orders WHERE status != 'cancelled' AND created_at >= ?", [db.now(-9 * DAY)]);
  const perDay = {};
  for (const o of recent) {
    const d = localDate(Date.parse(o.created_at.replace(" ", "T") + "Z"));
    const e = (perDay[d] = perDay[d] || { orders: 0, sales: 0 });
    e.orders++;
    if (o.status === "paid" || o.prepaid === 1) e.sales += o.total;
  }
  const today = localDate(Date.now());
  const last7 = [];
  for (let i = 6; i >= 0; i--) {
    const d = localDate(Date.now() - i * DAY);
    last7.push({ date: d, orders: perDay[d] ? perDay[d].orders : 0, sales: perDay[d] ? perDay[d].sales : 0 });
  }
  const pending = await one("SELECT COUNT(*) AS n, COALESCE(SUM(total), 0) AS s FROM orders WHERE status IN ('new','preparing','served') AND prepaid = 0");
  const paid = await one("SELECT COUNT(*) AS n, COALESCE(SUM(total), 0) AS s FROM orders WHERE (status = 'paid' OR (prepaid = 1 AND status != 'cancelled'))");
  res.set("Cache-Control", "no-store");
  res.json({
    today_orders: perDay[today] ? perDay[today].orders : 0,
    today_sales: perDay[today] ? perDay[today].sales : 0,
    pending_orders: pending.n,
    pending_amount: pending.s,
    paid_orders: paid.n,
    all_time_sales: paid.s,
    customers: (await one("SELECT COUNT(*) AS n FROM users WHERE role = 'customer'")).n,
    menu_items: (await one("SELECT COUNT(*) AS n FROM items")).n,
    by_method: await db.all("SELECT payment_method AS method, COUNT(*) AS orders, COALESCE(SUM(total), 0) AS amount FROM orders WHERE (status = 'paid' OR (prepaid = 1 AND status != 'cancelled')) GROUP BY payment_method"),
    top_items: await db.all(
      `SELECT oi.name, SUM(oi.qty) AS qty, SUM(oi.qty * oi.price) AS amount FROM order_items oi
       JOIN orders o ON o.id = oi.order_id WHERE o.status != 'cancelled' AND o.created_at >= ?
       GROUP BY oi.name ORDER BY SUM(oi.qty) DESC, oi.name LIMIT 5`,
      [db.now(-30 * DAY)]
    ),
    last7,
  });
});

app.get("/api/admin/customers", requireAdmin, async (_req, res) => {
  const customers = await db.all(
    `SELECT u.id, u.name, u.identifier AS phone, u.created_at, COUNT(o.id) AS orders,
            COALESCE(SUM(CASE WHEN o.status != 'cancelled' THEN o.total END), 0) AS spent, MAX(o.created_at) AS last_order
     FROM users u LEFT JOIN orders o ON o.user_id = u.id WHERE u.role = 'customer'
     GROUP BY u.id ORDER BY spent DESC, u.id DESC`
  );
  const guest = await db.get("SELECT COUNT(*) AS n, COALESCE(SUM(total), 0) AS s FROM orders WHERE user_id IS NULL AND status != 'cancelled'");
  res.set("Cache-Control", "no-store");
  res.json({ customers, guest });
});

app.get("/api/admin/settings", requireAdmin, async (_req, res) => res.json(await getSettings()));

app.put("/api/admin/settings", requireAdmin, async (req, res) => {
  const restaurant = str(req.body.restaurant, 40);
  let wa = String(req.body.whatsapp || "").replace(/\D/g, "");
  if (wa.length === 10) wa = "91" + wa;
  const upi = str(req.body.upi_id, 60);
  const upiName = str(req.body.upi_name, 40);
  if (!restaurant) return bad(res, "Enter the restaurant name");
  if (!/^\d{11,15}$/.test(wa)) return bad(res, "Enter the WhatsApp number (10 digits, or with country code)");
  if (upi && !/^[A-Za-z0-9._-]{2,}@[A-Za-z][A-Za-z0-9.-]{1,}$/.test(upi)) return bad(res, "UPI ID looks wrong. It should look like name@bank");
  await setSetting("restaurant", restaurant);
  await setSetting("whatsapp", wa);
  await setSetting("upi_id", upi);
  await setSetting("upi_name", upiName || restaurant);
  res.json(await getSettings());
});

app.post("/api/admin/password", requireAdmin, async (req, res) => {
  const cur = typeof req.body.current === "string" ? req.body.current : "";
  const next = typeof req.body.next === "string" ? req.body.next : "";
  const row = await db.get("SELECT password_hash FROM users WHERE id = ?", [req.user.id]);
  if (!bcrypt.compareSync(cur, row.password_hash)) return bad(res, "Current password is wrong", 401);
  if (next.length < 8 || next.length > 100) return bad(res, "New password must be at least 8 characters");
  await db.run("UPDATE users SET password_hash = ? WHERE id = ?", [bcrypt.hashSync(next, 10), req.user.id]);
  res.json({ ok: true });
});

function csvCell(v) {
  v = String(v == null ? "" : v);
  if (/^[=+\-@\t\r]/.test(v)) v = "'" + v; // stops spreadsheet formula injection
  return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
}
const EXPORTS = {
  orders: `SELECT o.id AS order_no, o.created_at, o.table_no AS "table", o.customer, o.phone, o.status, o.payment_method, o.payment_ref, o.total,
           (SELECT ${db.groupConcat("name || ' x' || qty", '; ')} FROM order_items WHERE order_id = o.id) AS items, o.note FROM orders o ORDER BY o.id`,
  customers: `SELECT u.name, u.identifier AS phone, u.created_at AS joined, COUNT(o.id) AS orders,
              COALESCE(SUM(CASE WHEN o.status != 'cancelled' THEN o.total END), 0) AS spent
              FROM users u LEFT JOIN orders o ON o.user_id = u.id WHERE u.role = 'customer' GROUP BY u.id ORDER BY u.id`,
  menu: `SELECT c.name AS category, i.name, i.description, i.price, CASE i.veg WHEN 1 THEN 'veg' ELSE 'non-veg' END AS type,
         CASE i.available WHEN 1 THEN 'yes' ELSE 'no' END AS available FROM items i JOIN categories c ON c.id = i.category_id ORDER BY c.position, i.position`,
};
app.get("/api/admin/export/:name", requireAdmin, async (req, res) => {
  const sql = EXPORTS[req.params.name];
  if (!sql) return bad(res, "Unknown export", 404);
  const rows = await db.all(sql);
  const cols = rows.length ? Object.keys(rows[0]) : [];
  const csv = [cols.join(",")].concat(rows.map((r) => cols.map((c) => csvCell(r[c])).join(","))).join("\n");
  res.type("text/csv").send("﻿" + csv);
});

// ---------- admin: menu ----------
app.get("/api/admin/menu", requireAdmin, async (_req, res) => {
  res.set("Cache-Control", "no-store");
  res.json({ categories: await loadMenu(true) });
});

app.post("/api/admin/categories", requireAdmin, async (req, res) => {
  const name = str(req.body.name, 40);
  const emoji = str(req.body.emoji, 8);
  if (!name) return bad(res, "Category name is required");
  const pos = (await db.get("SELECT COALESCE(MAX(position), -1) + 1 AS p FROM categories")).p;
  const id = await db.insert("INSERT INTO categories (name, emoji, position) VALUES (?, ?, ?)", [name, emoji, pos]);
  res.status(201).json({ id });
});

app.patch("/api/admin/categories/:id", requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  const cur = await db.get("SELECT * FROM categories WHERE id = ?", [id]);
  if (!cur) return bad(res, "Category not found", 404);
  const name = req.body.name !== undefined ? str(req.body.name, 40) : cur.name;
  const emoji = req.body.emoji !== undefined ? str(req.body.emoji, 8) : cur.emoji;
  if (!name) return bad(res, "Category name is required");
  await db.run("UPDATE categories SET name = ?, emoji = ? WHERE id = ?", [name, emoji, id]);
  res.json({ ok: true });
});

app.delete("/api/admin/categories/:id", requireAdmin, async (req, res) => {
  await db.run("DELETE FROM categories WHERE id = ?", [Number(req.params.id)]);
  res.json({ ok: true });
});

async function readItemFields(body, cur) {
  const f = {
    category_id: body.category_id !== undefined ? Number(body.category_id) : cur.category_id,
    name: body.name !== undefined ? str(body.name, 80) : cur.name,
    description: body.description !== undefined ? str(body.description, 160) : cur.description,
    price: body.price !== undefined ? Number(body.price) : cur.price,
    veg: body.veg !== undefined ? (body.veg ? 1 : 0) : cur.veg,
    available: body.available !== undefined ? (body.available ? 1 : 0) : cur.available,
  };
  if (!f.name) return { error: "Item name is required" };
  if (!isInt(f.price) || f.price < 0 || f.price > 100000) return { error: "Price must be a whole number in rupees" };
  if (!isInt(f.category_id) || !(await db.get("SELECT 1 AS ok FROM categories WHERE id = ?", [f.category_id]))) {
    return { error: "Choose a valid category" };
  }
  return { f };
}

app.post("/api/admin/items", requireAdmin, async (req, res) => {
  const blank = { category_id: null, name: "", description: "", price: 0, veg: 1, available: 1 };
  const { f, error } = await readItemFields(req.body, blank);
  if (error) return bad(res, error);
  const pos = (await db.get("SELECT COALESCE(MAX(position), -1) + 1 AS p FROM items WHERE category_id = ?", [f.category_id])).p;
  const id = await db.insert(
    "INSERT INTO items (category_id, name, description, price, veg, available, position) VALUES (?, ?, ?, ?, ?, ?, ?)",
    [f.category_id, f.name, f.description, f.price, f.veg, f.available, pos]
  );
  res.status(201).json({ id });
});

app.patch("/api/admin/items/:id", requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  const cur = await db.get("SELECT * FROM items WHERE id = ?", [id]);
  if (!cur) return bad(res, "Item not found", 404);
  const { f, error } = await readItemFields(req.body, cur);
  if (error) return bad(res, error);
  await db.run("UPDATE items SET category_id = ?, name = ?, description = ?, price = ?, veg = ?, available = ? WHERE id = ?", [
    f.category_id, f.name, f.description, f.price, f.veg, f.available, id,
  ]);
  res.json({ ok: true });
});

app.delete("/api/admin/items/:id", requireAdmin, async (req, res) => {
  await db.run("DELETE FROM items WHERE id = ?", [Number(req.params.id)]);
  res.json({ ok: true });
});

// ---------- pages ----------
// the dashboard page itself is only served to a logged-in admin
app.get("/admin.html", async (req, res) => {
  if (!req.user || req.user.role !== "admin") return res.redirect("/login.html?next=/admin.html");
  res.sendFile(path.join(__dirname, "public", "admin.html"));
});
app.get("/admin", (_req, res) => res.redirect("/admin.html"));

app.use(express.static(path.join(__dirname, "public"), { index: "index.html", extensions: ["html"] }));

app.use("/api", (_req, res) => bad(res, "Not found", 404));

// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => {
  if (err.type === "entity.parse.failed") return bad(res, "Invalid request");
  console.error(err);
  bad(res, "Something went wrong", 500);
});

ready
  .then(() => {
    app
      .listen(PORT, () => {
        console.log(`${RESTAURANT} running on http://localhost:${PORT}`);
        console.log(`  Menu:   http://localhost:${PORT}/?table=5`);
        console.log(`  Admin:  http://localhost:${PORT}/admin`);
      })
      .on("error", (e) => { console.error(e.message); process.exit(1); });
  })
  .catch((e) => { console.error("Could not start the database:", e.message); process.exit(1); });
