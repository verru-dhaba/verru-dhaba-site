const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "data");
try { fs.mkdirSync(DATA_DIR, { recursive: true }); } catch (_) { /* only needed for the SQLite file and secret.key */ }

// With DATABASE_URL set the site uses PostgreSQL (data survives restarts on free hosting).
// Without it, it uses the SQLite file built into Node.js (needs Node 22.13+), as before.
const DATABASE_URL = (process.env.DATABASE_URL || "").trim();
const USE_PG = !!DATABASE_URL;

let run1, all1, exec1, withTx, close1;

if (USE_PG) {
  const { Pool, types } = require("pg");
  types.setTypeParser(20, (v) => Number(v));    // bigint (COUNT, SUM) -> number
  types.setTypeParser(1700, (v) => parseFloat(v)); // numeric -> number
  // the pg driver would let ?sslmode= in the URL override our own setting, so it is removed here
  let url = DATABASE_URL, host = "";
  try {
    const u = new URL(DATABASE_URL);
    host = u.hostname;
    u.searchParams.delete("sslmode");
    u.searchParams.delete("channel_binding");
    url = u.toString();
  } catch (_) { /* leave as is */ }
  const local = ["localhost", "127.0.0.1", "::1"].includes(host);
  const noSsl = local || String(process.env.DATABASE_SSL).toLowerCase() === "false";
  const pool = new Pool({
    connectionString: url,
    max: 5,
    idleTimeoutMillis: 10000,       // free databases close idle connections; reconnect cleanly
    connectionTimeoutMillis: 15000, // a sleeping free database can take a few seconds to wake
    ssl: noSsl ? false : { rejectUnauthorized: String(process.env.DATABASE_SSL_VERIFY).toLowerCase() !== "false" },
  });
  pool.on("error", (e) => console.error("Database connection error:", e.message));
  const q = (client) => async (sql, p = []) => {
    let n = 0;
    return client.query(sql.replace(/\?/g, () => "$" + ++n), p);
  };
  const base = q(pool);
  all1 = async (sql, p) => (await base(sql, p)).rows;
  run1 = async (sql, p) => ({ changes: (await base(sql, p)).rowCount });
  exec1 = (sql) => pool.query(sql);
  withTx = async (fn) => {
    const client = await pool.connect();
    const qc = q(client);
    const api = {
      all: async (sql, p) => (await qc(sql, p)).rows,
      run: async (sql, p) => ({ changes: (await qc(sql, p)).rowCount }),
    };
    try {
      await client.query("BEGIN");
      const out = await fn(api);
      await client.query("COMMIT");
      return out;
    } catch (e) {
      try { await client.query("ROLLBACK"); } catch (_) {}
      throw e;
    } finally {
      client.release();
    }
  };
  close1 = () => pool.end();
} else {
  let DatabaseSync;
  try {
    ({ DatabaseSync } = require("node:sqlite"));
  } catch (e) {
    console.error("\nThis project needs Node.js 22.13 or newer (you have " + process.version + ").");
    console.error("Download the LTS version from https://nodejs.org and install it, then try again.\n");
    process.exit(1);
  }
  process.removeAllListeners("warning");
  process.on("warning", (w) => { if (w.name !== "ExperimentalWarning") console.warn(w); });
  const raw = new DatabaseSync(path.join(DATA_DIR, "dhaba.db"));
  raw.exec("PRAGMA journal_mode = WAL");
  raw.exec("PRAGMA foreign_keys = ON");
  all1 = async (sql, p = []) => raw.prepare(sql).all(...p);
  run1 = async (sql, p = []) => ({ changes: Number(raw.prepare(sql).run(...p).changes) });
  exec1 = async (sql) => raw.exec(sql);
  // one transaction at a time, so two requests can never mix their statements
  let lock = Promise.resolve();
  withTx = (fn) => {
    const job = lock.then(async () => {
      raw.exec("BEGIN");
      try {
        const out = await fn({ all: all1, run: run1 });
        raw.exec("COMMIT");
        return out;
      } catch (e) {
        raw.exec("ROLLBACK");
        throw e;
      }
    });
    lock = job.catch(() => {});
    return job;
  };
  close1 = async () => raw.close();
}

// One small interface for both databases. Write SQL with ? placeholders.
const methods = (all, run) => ({
  all,
  run,
  get: async (sql, p) => (await all(sql, p))[0],
  // INSERT that returns the new row's id
  insert: async (sql, p) => Number((await all(sql + " RETURNING id", p))[0].id),
});
const db = {
  ...methods(all1, run1),
  exec: exec1,
  kind: USE_PG ? "postgres" : "sqlite",
  // Runs fn(tx) as one transaction: everything is saved together or not at all.
  // Keep slow things (network calls) out of fn.
  tx: (fn) => withTx((api) => fn(methods(api.all, api.run))),
  // locks the selected row until the transaction ends (PostgreSQL only; SQLite has one writer anyway)
  forUpdate: USE_PG ? " FOR UPDATE" : "",
  // current UTC time as "YYYY-MM-DD HH:MM:SS", the same format the database stores
  now: (offsetMs = 0) => new Date(Date.now() + offsetMs).toISOString().slice(0, 19).replace("T", " "),
  // joins values from several rows into one text
  groupConcat: (expr, sep) => (USE_PG ? `string_agg(${expr}, '${sep}')` : `group_concat(${expr}, '${sep}')`),
  close: close1,
};

const ID = USE_PG ? "SERIAL PRIMARY KEY" : "INTEGER PRIMARY KEY AUTOINCREMENT";
const NOW = USE_PG ? "(to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))" : "(datetime('now'))";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id            ${ID},
  name          TEXT NOT NULL,
  identifier    TEXT NOT NULL UNIQUE,          -- phone number for customers, username for admin
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'customer' CHECK (role IN ('customer','admin')),
  created_at    TEXT NOT NULL DEFAULT ${NOW}
);

CREATE TABLE IF NOT EXISTS categories (
  id        ${ID},
  name      TEXT NOT NULL,
  emoji     TEXT NOT NULL DEFAULT '',
  position  INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS items (
  id           ${ID},
  category_id  INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  description  TEXT NOT NULL DEFAULT '',
  price        INTEGER NOT NULL CHECK (price >= 0),
  veg          INTEGER NOT NULL DEFAULT 1,
  available    INTEGER NOT NULL DEFAULT 1,
  position     INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS orders (
  id             ${ID},
  table_no       TEXT NOT NULL,
  user_id        INTEGER REFERENCES users(id) ON DELETE SET NULL,
  customer       TEXT NOT NULL DEFAULT '',
  note           TEXT NOT NULL DEFAULT '',
  total          INTEGER NOT NULL,
  status         TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','preparing','served','paid','cancelled')),
  created_at     TEXT NOT NULL DEFAULT ${NOW},
  updated_at     TEXT NOT NULL DEFAULT ${NOW},
  payment_method TEXT NOT NULL DEFAULT 'cash',
  phone          TEXT NOT NULL DEFAULT '',
  payment_ref    TEXT NOT NULL DEFAULT '',
  prepaid        INTEGER NOT NULL DEFAULT 0,
  wa_status      TEXT NOT NULL DEFAULT ''
);

-- snapshot of name and price at order time, so later menu edits never change old orders
CREATE TABLE IF NOT EXISTS order_items (
  id        ${ID},
  order_id  INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  item_id   INTEGER,
  name      TEXT NOT NULL,
  price     INTEGER NOT NULL,
  qty       INTEGER NOT NULL CHECK (qty > 0)
);

CREATE TABLE IF NOT EXISTS otps (
  phone      TEXT PRIMARY KEY,
  code_hash  TEXT NOT NULL,
  expires_at BIGINT NOT NULL,
  attempts   INTEGER NOT NULL DEFAULT 0,
  last_sent  BIGINT NOT NULL,
  hour_start BIGINT NOT NULL,
  hour_count INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- online payments waiting to be confirmed; they become real orders only after the money is verified
CREATE TABLE IF NOT EXISTS checkouts (
  rz_order_id   TEXT PRIMARY KEY,
  rz_payment_id TEXT NOT NULL DEFAULT '',
  payload       TEXT NOT NULL,
  order_id      INTEGER,
  created_at    TEXT NOT NULL DEFAULT ${NOW}
);

CREATE INDEX IF NOT EXISTS idx_items_category ON items(category_id);
CREATE INDEX IF NOT EXISTS idx_orders_status  ON orders(status, created_at);
CREATE INDEX IF NOT EXISTS idx_orders_user    ON orders(user_id);
CREATE INDEX IF NOT EXISTS idx_oi_order       ON order_items(order_id);
`;

// ---------- upgrade older SQLite files ----------
async function upgradeOldSqlite() {
  if (USE_PG) return;
  const cols = (await db.all("PRAGMA table_info(orders)")).map((c) => c.name);
  const add = {
    payment_method: "TEXT NOT NULL DEFAULT 'cash'",
    phone: "TEXT NOT NULL DEFAULT ''",
    payment_ref: "TEXT NOT NULL DEFAULT ''",
    prepaid: "INTEGER NOT NULL DEFAULT 0",
    wa_status: "TEXT NOT NULL DEFAULT ''",
  };
  for (const [name, def] of Object.entries(add)) {
    if (!cols.includes(name)) await db.exec(`ALTER TABLE orders ADD COLUMN ${name} ${def}`);
  }
}

// ---------- first run: seed menu ----------
const SEED = [
  ["Starters", "🔥", [
    ["Paneer Tikka", "Tandoor-grilled paneer, mint chutney", 220, 1],
    ["Hara Bhara Kabab", "Spinach & green pea patties", 180, 1],
    ["Chicken Tikka", "Smoky charcoal-grilled chicken", 260, 0],
    ["Fish Fry", "Crisp masala-coated fish", 280, 0],
    ["Chicken 65", "Spicy, curry-leaf tossed", 240, 0],
  ]],
  ["Veg Mains", "🥘", [
    ["Dal Tadka", "Yellow dal, ghee & garlic tadka", 150, 1],
    ["Paneer Butter Masala", "Creamy tomato gravy", 230, 1],
    ["Kadai Paneer", "Capsicum, onion, kadai masala", 240, 1],
    ["Aloo Gobi", "Dry-style home cooking", 160, 1],
    ["Mixed Veg Curry", "Seasonal veggies, rich gravy", 180, 1],
  ]],
  ["Non-Veg Mains", "🍗", [
    ["Butter Chicken", "Tender chicken, buttery tomato gravy", 300, 0],
    ["Dhaba Chicken Curry", "Spicy country-style, bone-in", 280, 0],
    ["Mutton Rogan Josh", "Slow-cooked Kashmiri-style mutton", 380, 0],
    ["Egg Curry", "Boiled eggs in onion-tomato masala", 170, 0],
    ["Fish Curry", "Tangy coastal-style gravy", 320, 0],
  ]],
  ["Breads & Rice", "🫓", [
    ["Tandoori Roti", "Whole wheat, fresh from the tandoor", 20, 1],
    ["Butter Naan", "Soft, buttery, fluffy", 40, 1],
    ["Garlic Naan", "Garlic & coriander", 50, 1],
    ["Jeera Rice", "Cumin-tempered basmati", 120, 1],
    ["Chicken Biryani", "Dum-cooked, served with raita", 260, 0],
    ["Veg Biryani", "Fragrant, vegetable dum biryani", 200, 1],
  ]],
  ["Drinks & Sweets", "🥛", [
    ["Masala Chai", "Cutting chai, ginger & cardamom", 20, 1],
    ["Sweet Lassi", "Thick, chilled, malai on top", 70, 1],
    ["Fresh Lime Soda", "Sweet, salted or mixed", 50, 1],
    ["Gulab Jamun (2 pcs)", "Warm, soaked in saffron syrup", 60, 1],
    ["Kulfi", "Malai kulfi on a stick", 70, 1],
  ]],
];

async function seedMenu() {
  const count = (await db.get("SELECT COUNT(*) AS n FROM categories")).n;
  if (count > 0) return;
  await db.tx(async (t) => {
    for (let ci = 0; ci < SEED.length; ci++) {
      const [name, emoji, items] = SEED[ci];
      const catId = await t.insert("INSERT INTO categories (name, emoji, position) VALUES (?, ?, ?)", [name, emoji, ci]);
      for (let ii = 0; ii < items.length; ii++) {
        const [n, d, p, v] = items[ii];
        await t.run("INSERT INTO items (category_id, name, description, price, veg, position) VALUES (?, ?, ?, ?, ?, ?)", [catId, n, d, p, v, ii]);
      }
    }
  });
}

// ---------- first run: create admin ----------
async function ensureAdmin() {
  const username = (process.env.ADMIN_USER || "admin").trim().toLowerCase();
  const exists = await db.get("SELECT id FROM users WHERE role = 'admin' LIMIT 1");
  if (exists) return;
  let password = process.env.ADMIN_PASSWORD;
  let generated = false;
  if (!password) {
    password = crypto.randomBytes(6).toString("base64url");
    generated = true;
  }
  await db.run("INSERT INTO users (name, identifier, password_hash, role) VALUES (?, ?, ?, 'admin')", [
    "Owner",
    username,
    bcrypt.hashSync(password, 10),
  ]);
  console.log("\n==============================================");
  console.log(" Admin account created");
  console.log("   username: " + username);
  if (generated) {
    console.log("   password: " + password + "   (shown once, change it with: npm run set-admin-password -- <new>)");
  } else {
    console.log("   password: taken from ADMIN_PASSWORD in your environment");
  }
  console.log("==============================================\n");
}

// the server waits for this before it starts accepting visitors
const ready = (async () => {
  await db.exec(SCHEMA);
  await upgradeOldSqlite();
  await seedMenu();
  await ensureAdmin();
  console.log("Database ready (" + db.kind + ")");
})();

module.exports = { db, DATA_DIR, ready };
