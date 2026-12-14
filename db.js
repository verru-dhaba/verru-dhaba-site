const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "data");
fs.mkdirSync(DATA_DIR, { recursive: true });

// Uses the SQLite database that is built into Node.js (no compiling or extra install needed).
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
const db = {
  exec: (sql) => raw.exec(sql),
  prepare: (sql) => raw.prepare(sql),
  pragma: (p) => raw.exec("PRAGMA " + p),
  // runs fn inside one transaction: everything is saved together or not at all
  transaction: (fn) => (...args) => {
    raw.exec("BEGIN");
    try {
      const out = fn(...args);
      raw.exec("COMMIT");
      return out;
    } catch (err) {
      raw.exec("ROLLBACK");
      throw err;
    }
  },
};
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT NOT NULL,
  identifier    TEXT NOT NULL UNIQUE,          -- phone number for customers, username for admin
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'customer' CHECK (role IN ('customer','admin')),
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS categories (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  name      TEXT NOT NULL,
  emoji     TEXT NOT NULL DEFAULT '',
  position  INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS items (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  category_id  INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  description  TEXT NOT NULL DEFAULT '',
  price        INTEGER NOT NULL CHECK (price >= 0),
  veg          INTEGER NOT NULL DEFAULT 1,
  available    INTEGER NOT NULL DEFAULT 1,
  position     INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS orders (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  table_no    TEXT NOT NULL,
  user_id     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  customer    TEXT NOT NULL DEFAULT '',
  note        TEXT NOT NULL DEFAULT '',
  total       INTEGER NOT NULL,
  status      TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','preparing','served','paid','cancelled')),
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

-- snapshot of name and price at order time, so later menu edits never change old orders
CREATE TABLE IF NOT EXISTS order_items (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id  INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  item_id   INTEGER,
  name      TEXT NOT NULL,
  price     INTEGER NOT NULL,
  qty       INTEGER NOT NULL CHECK (qty > 0)
);

CREATE TABLE IF NOT EXISTS otps (
  phone      TEXT PRIMARY KEY,
  code_hash  TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  attempts   INTEGER NOT NULL DEFAULT 0,
  last_sent  INTEGER NOT NULL,
  hour_start INTEGER NOT NULL,
  hour_count INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_items_category ON items(category_id);
CREATE INDEX IF NOT EXISTS idx_orders_status  ON orders(status, created_at);
CREATE INDEX IF NOT EXISTS idx_orders_user    ON orders(user_id);
CREATE INDEX IF NOT EXISTS idx_oi_order       ON order_items(order_id);
`);

// ---------- upgrade older databases ----------
const orderCols = db.prepare("PRAGMA table_info(orders)").all().map((c) => c.name);
if (!orderCols.includes("payment_method")) db.exec("ALTER TABLE orders ADD COLUMN payment_method TEXT NOT NULL DEFAULT 'cash'");
if (!orderCols.includes("phone")) db.exec("ALTER TABLE orders ADD COLUMN phone TEXT NOT NULL DEFAULT ''");
if (!orderCols.includes("payment_ref")) db.exec("ALTER TABLE orders ADD COLUMN payment_ref TEXT NOT NULL DEFAULT ''");

if (!orderCols.includes("prepaid")) db.exec("ALTER TABLE orders ADD COLUMN prepaid INTEGER NOT NULL DEFAULT 0");
if (!orderCols.includes("wa_status")) db.exec("ALTER TABLE orders ADD COLUMN wa_status TEXT NOT NULL DEFAULT ''");

// online payments waiting to be confirmed; they become real orders only after the money is verified
db.exec(`
CREATE TABLE IF NOT EXISTS checkouts (
  rz_order_id   TEXT PRIMARY KEY,
  rz_payment_id TEXT NOT NULL DEFAULT '',
  payload       TEXT NOT NULL,
  order_id      INTEGER,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
)`);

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

function seedMenu() {
  const count = db.prepare("SELECT COUNT(*) AS n FROM categories").get().n;
  if (count > 0) return;
  const addCat = db.prepare("INSERT INTO categories (name, emoji, position) VALUES (?, ?, ?)");
  const addItem = db.prepare(
    "INSERT INTO items (category_id, name, description, price, veg, position) VALUES (?, ?, ?, ?, ?, ?)"
  );
  db.transaction(() => {
    SEED.forEach(([name, emoji, items], ci) => {
      const catId = addCat.run(name, emoji, ci).lastInsertRowid;
      items.forEach(([n, d, p, v], ii) => addItem.run(catId, n, d, p, v, ii));
    });
  })();
}

// ---------- first run: create admin ----------
function ensureAdmin() {
  const username = (process.env.ADMIN_USER || "admin").trim().toLowerCase();
  const exists = db.prepare("SELECT id FROM users WHERE role = 'admin' LIMIT 1").get();
  if (exists) return;
  let password = process.env.ADMIN_PASSWORD;
  let generated = false;
  if (!password) {
    password = crypto.randomBytes(6).toString("base64url");
    generated = true;
  }
  db.prepare("INSERT INTO users (name, identifier, password_hash, role) VALUES (?, ?, ?, 'admin')").run(
    "Owner",
    username,
    bcrypt.hashSync(password, 10)
  );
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

seedMenu();
ensureAdmin();

module.exports = { db, DATA_DIR };
