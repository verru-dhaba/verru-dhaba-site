/* Verru Dhaba: uses the real server when it is running. If no server is found
   (for example the folder is opened with VS Code Live Server), it falls back to a
   database kept inside this browser, so every page still works. */

window.__makeLocal = function () {
  const KEY = "vd_db_v1", SKEY = "vd_sess_v1";
  const SEED = [{"name":"Starters","emoji":"🔥","items":[{"name":"Paneer Tikka","desc":"Tandoor-grilled paneer, mint chutney","price":220,"veg":true},{"name":"Hara Bhara Kabab","desc":"Spinach & green pea patties","price":180,"veg":true},{"name":"Chicken Tikka","desc":"Smoky charcoal-grilled chicken","price":260,"veg":false},{"name":"Fish Fry","desc":"Crisp masala-coated fish","price":280,"veg":false},{"name":"Chicken 65","desc":"Spicy, curry-leaf tossed","price":240,"veg":false}]},{"name":"Veg Mains","emoji":"🥘","items":[{"name":"Dal Tadka","desc":"Yellow dal, ghee & garlic tadka","price":150,"veg":true},{"name":"Paneer Butter Masala","desc":"Creamy tomato gravy","price":230,"veg":true},{"name":"Kadai Paneer","desc":"Capsicum, onion, kadai masala","price":240,"veg":true},{"name":"Aloo Gobi","desc":"Dry-style home cooking","price":160,"veg":true},{"name":"Mixed Veg Curry","desc":"Seasonal veggies, rich gravy","price":180,"veg":true}]},{"name":"Non-Veg Mains","emoji":"🍗","items":[{"name":"Butter Chicken","desc":"Tender chicken, buttery tomato gravy","price":300,"veg":false},{"name":"Dhaba Chicken Curry","desc":"Spicy country-style, bone-in","price":280,"veg":false},{"name":"Mutton Rogan Josh","desc":"Slow-cooked Kashmiri-style mutton","price":380,"veg":false},{"name":"Egg Curry","desc":"Boiled eggs in onion-tomato masala","price":170,"veg":false},{"name":"Fish Curry","desc":"Tangy coastal-style gravy","price":320,"veg":false}]},{"name":"Breads & Rice","emoji":"🫓","items":[{"name":"Tandoori Roti","desc":"Whole wheat, fresh from the tandoor","price":20,"veg":true},{"name":"Butter Naan","desc":"Soft, buttery, fluffy","price":40,"veg":true},{"name":"Garlic Naan","desc":"Garlic & coriander","price":50,"veg":true},{"name":"Jeera Rice","desc":"Cumin-tempered basmati","price":120,"veg":true},{"name":"Chicken Biryani","desc":"Dum-cooked, served with raita","price":260,"veg":false},{"name":"Veg Biryani","desc":"Fragrant, vegetable dum biryani","price":200,"veg":true}]},{"name":"Drinks & Sweets","emoji":"🥛","items":[{"name":"Masala Chai","desc":"Cutting chai, ginger & cardamom","price":20,"veg":true},{"name":"Sweet Lassi","desc":"Thick, chilled, malai on top","price":70,"veg":true},{"name":"Fresh Lime Soda","desc":"Sweet, salted or mixed","price":50,"veg":true},{"name":"Gulab Jamun (2 pcs)","desc":"Warm, soaked in saffron syrup","price":60,"veg":true},{"name":"Kulfi","desc":"Malai kulfi on a stick","price":70,"veg":true}]}];
  const hash = (p) => { let a = 0x811c9dc5, b = 0x1b873593; for (let i = 0; i < p.length; i++) { a = Math.imul(a ^ p.charCodeAt(i), 16777619); b = Math.imul(b + p.charCodeAt(i), 2246822519); } return (a >>> 0).toString(16) + (b >>> 0).toString(16); };
  try { localStorage.setItem("__vd_t", "1"); localStorage.removeItem("__vd_t"); } catch (e) { window.VD_MEMORY_ONLY = true; }
  function fresh() {
    const d = { users: [], cats: [], items: [], orders: [], seq: { u: 1, c: 1, i: 1, o: 1 }, settings: { restaurant: "Verru Dhaba", whatsapp: "919019934781", upi_id: "", upi_name: "Verru Dhaba" } };
    SEED.forEach((c, ci) => { const cid = d.seq.c++; d.cats.push({ id: cid, name: c.name, emoji: c.emoji, position: ci });
      c.items.forEach((it, ii) => d.items.push({ id: d.seq.i++, category_id: cid, name: it.name, description: it.desc, price: it.price, veg: it.veg ? 1 : 0, available: 1, position: ii })); });
    d.users.push({ id: d.seq.u++, name: "Owner", identifier: "admin", pw: hash("admin12345"), role: "admin" });
    return d;
  }
  let db = null;
  try { db = JSON.parse(localStorage.getItem(KEY)); } catch (e) {}
  if (!db) db = fresh();
  db.settings = db.settings || fresh().settings;
  let memSess = null;
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(db)); } catch (e) {} };
  const getSess = () => { try { return Number(localStorage.getItem(SKEY)) || memSess; } catch (e) { return memSess; } };
  const setSess = (id) => { memSess = id; try { id ? localStorage.setItem(SKEY, String(id)) : localStorage.removeItem(SKEY); } catch (e) {} };
  save();

  const json = (o, s) => new Response(JSON.stringify(o), { status: s || 200, headers: { "Content-Type": "application/json" } });
  const bad = (m, s) => json({ error: m }, s || 400);
  const meUser = () => db.users.find((u) => u.id === getSess()) || null;
  const pub = (u) => ({ id: u.id, name: u.name, identifier: u.identifier, role: u.role });
  const str = (v, n) => (typeof v === "string" ? v.trim().slice(0, n) : "");
  const money = (n) => "₹" + Number(n).toLocaleString("en-IN");
  const now = () => new Date().toISOString().slice(0, 19).replace("T", " ");
  const normPhone = (v) => { let d = String(v || "").replace(/\D/g, ""); if (d.length === 12 && d.startsWith("91")) d = d.slice(2); return /^\d{10}$/.test(d) ? d : null; };

  const loadMenu = () => db.cats.slice().sort((a, b) => a.position - b.position).map((c) => ({
    id: c.id, name: c.name, emoji: c.emoji,
    items: db.items.filter((i) => i.category_id === c.id).sort((a, b) => a.position - b.position).map((i) => ({ id: i.id, category_id: i.category_id, name: i.name, description: i.description, price: i.price, veg: !!i.veg, available: !!i.available })),
  }));
  const withItems = (o) => Object.assign({}, o, { items: o.lines });
  const outOrder = (o) => ({ id: o.id, table_no: o.table_no, customer: o.customer, phone: o.phone || "", note: o.note, total: o.total, status: o.status, created_at: o.created_at, updated_at: o.updated_at, items: o.lines, payment_method: o.payment_method || "cash", payment_ref: o.payment_ref || "" });

  function readItem(b, cur) {
    const f = { category_id: b.category_id !== undefined ? Number(b.category_id) : cur.category_id, name: b.name !== undefined ? str(b.name, 80) : cur.name,
      description: b.description !== undefined ? str(b.description, 160) : cur.description, price: b.price !== undefined ? Number(b.price) : cur.price,
      veg: b.veg !== undefined ? (b.veg ? 1 : 0) : cur.veg, available: b.available !== undefined ? (b.available ? 1 : 0) : cur.available };
    if (!f.name) return { error: "Item name is required" };
    if (!Number.isInteger(f.price) || f.price < 0 || f.price > 100000) return { error: "Price must be a whole number in rupees" };
    if (!db.cats.find((c) => c.id === f.category_id)) return { error: "Choose a valid category" };
    return { f };
  }

  function sync() {
    try { const raw = localStorage.getItem(KEY); if (raw) db = JSON.parse(raw); } catch (e) {}
    db.settings = db.settings || { restaurant: "Verru Dhaba", whatsapp: "919019934781", upi_id: "", upi_name: "Verru Dhaba" };
  }
  function handle(url, opts) {
    sync();
    const method = (opts.method || "GET").toUpperCase();
    const [path, qs] = url.split("?");
    const q = new URLSearchParams(qs || "");
    let b = {}; try { b = opts.body ? JSON.parse(opts.body) : {}; } catch (e) {}
    const u = meUser();
    let m;

    if (path === "/api/config") { const S = db.settings; return json({ restaurant: S.restaurant, requireLogin: false, otp: { testMode: true }, payments: { cash: true, upi: !!S.upi_id, upiId: S.upi_id, upiName: S.upi_name || S.restaurant } }); }
    if (path === "/api/auth/otp/send") {
      const phone = normPhone(b.phone);
      if (!phone) return bad("Enter a valid 10-digit mobile number");
      const ex = db.users.find((x) => x.identifier === phone);
      if (ex && ex.role === "admin") return bad("This account logs in with a password");
      const code = String(100000 + Math.floor(Math.random() * 900000));
      db.otps = db.otps || {}; db.otps[phone] = { code: code, exp: Date.now() + 300000, tries: 0 }; save();
      return json({ ok: true, resendIn: 30, testCode: code });
    }
    if (path === "/api/auth/otp/verify") {
      const phone = normPhone(b.phone), code = String(b.code || "").replace(/\D/g, "");
      const rec = phone && db.otps && db.otps[phone];
      if (!rec || Date.now() > rec.exp) return bad("This code has expired. Please ask for a new one.", 401);
      if (rec.tries >= 5) { delete db.otps[phone]; save(); return bad("Too many wrong tries. Please ask for a new code.", 429); }
      if (rec.code !== code) { rec.tries++; save(); return bad("Wrong code. Please check and try again.", 401); }
      delete db.otps[phone];
      let usr = db.users.find((x) => x.identifier === phone);
      if (usr && usr.role === "admin") return bad("This account logs in with a password");
      if (!usr) { usr = { id: db.seq.u++, name: str(b.name, 60) || "Guest " + phone.slice(-4), identifier: phone, pw: hash("otp-" + Math.random()), role: "customer", created_at: now() }; db.users.push(usr); }
      save(); setSess(usr.id); return json({ user: pub(usr) });
    }
    if (path === "/api/auth/me") return json({ user: u ? pub(u) : null });
    if (path === "/api/auth/logout") { setSess(null); return json({ ok: true }); }
    if (path === "/api/auth/signup") {
      const name = str(b.name, 60), phone = normPhone(b.phone), pw = typeof b.password === "string" ? b.password : "";
      if (name.length < 2) return bad("Please enter your name");
      if (!phone) return bad("Enter a valid 10-digit mobile number");
      if (pw.length < 6) return bad("Password must be at least 6 characters");
      if (db.users.find((x) => x.identifier === phone)) return bad("This number is already registered. Please log in.", 409);
      const nu = { id: db.seq.u++, name, identifier: phone, pw: hash(pw), role: "customer", created_at: now() };
      db.users.push(nu); save(); setSess(nu.id); return json({ user: pub(nu) }, 201);
    }
    if (path === "/api/auth/login") {
      const raw = str(b.identifier, 40), pw = typeof b.password === "string" ? b.password : "";
      if (!raw || !pw) return bad("Enter your mobile number (or admin username) and password");
      const ident = normPhone(raw) || raw.toLowerCase();
      const row = db.users.find((x) => x.identifier === ident);
      if (!row || row.pw !== hash(pw)) return bad("Wrong number or password", 401);
      setSess(row.id); return json({ user: pub(row) });
    }
    if (path === "/api/menu") return json({ categories: loadMenu().filter((c) => c.items.length) });

    if (path === "/api/orders" && method === "POST") {
      const table = str(b.table, 4);
      if (!/^[A-Za-z0-9]{1,4}$/.test(table)) return bad("Enter a valid table number");
      if (!Array.isArray(b.items) || !b.items.length) return bad("Your order is empty");
      const want = new Map();
      for (const l of b.items) { const id = Number(l && l.id), qty = Number(l && l.qty); if (!Number.isInteger(id) || !Number.isInteger(qty) || qty < 1 || qty > 50) return bad("Invalid item in order"); want.set(id, (want.get(id) || 0) + qty); }
      const lines = []; let total = 0;
      for (const [id, qty] of want) {
        const it = db.items.find((i) => i.id === id);
        if (!it) return bad("Some items are no longer on the menu. Please refresh.", 409);
        if (!it.available) return bad("Sold out: " + it.name + ". Please remove and try again.", 409);
        total += it.price * qty; lines.push({ name: it.name, price: it.price, qty });
      }
      const customer = u && u.role === "customer" ? u.name : "";
      const note = str(b.note, 200);
      const S = db.settings;
      const method = str(b.payment_method, 10) || "cash";
      if (!["cash", "upi"].includes(method) || (method === "upi" && !S.upi_id)) return bad("Choose a valid payment method");
      const payRef = method === "upi" ? str(b.payment_ref, 40).replace(/[^A-Za-z0-9 _.-]/g, "") : "";
      const o = { id: db.seq.o++, payment_method: method, payment_ref: payRef, table_no: table, user_id: u ? u.id : null, customer, phone: normPhone(b.phone) || (u && u.role === "customer" ? normPhone(u.identifier) : "") || "", note, total, status: "new", created_at: now(), updated_at: now(), lines };
      db.orders.push(o); save();
      const msg = `*New order #${o.id} - ${S.restaurant}*\nTable: *${table}*\n` + (customer ? `Name: ${customer}\n` : "") + "\n" +
        lines.map((l, n) => `${n + 1}. ${l.name} x ${l.qty} = ${money(l.price * l.qty)}`).join("\n") + `\n\n*Total: ${money(total)}*` + `\nPayment: ${method === "upi" ? "UPI" + (payRef ? " (ref " + payRef + ")" : " (paid or paying now)") : "Cash at counter"}` + (note ? `\nNote: ${note}` : "");
      return json({ id: o.id, total, waUrl: `https://wa.me/${S.whatsapp}?text=${encodeURIComponent(msg)}` }, 201);
    }
    if (path === "/api/my-orders") {
      if (!u) return bad("Please log in", 401);
      return json({ orders: db.orders.filter((o) => o.user_id === u.id).sort((a, b) => b.id - a.id).slice(0, 30).map(outOrder) });
    }

    if (path.startsWith("/api/admin/")) {
      if (!u) return bad("Please log in", 401);
      if (u.role !== "admin") return bad("Admins only", 403);
      if (path === "/api/admin/orders" && method === "GET") {
        const closed = q.get("view") === "closed";
        const list = db.orders.filter((o) => closed ? ["paid", "cancelled"].includes(o.status) : ["new", "preparing", "served"].includes(o.status));
        list.sort((a, b) => closed ? b.id - a.id : a.id - b.id);
        const counts = {}; db.orders.forEach((o) => { counts[o.status] = (counts[o.status] || 0) + 1; });
        return json({ orders: (closed ? list.slice(0, 100) : list).map(outOrder), counts });
      }
      if ((m = path.match(/^\/api\/admin\/orders\/(\d+)$/)) && method === "PATCH") {
        const o = db.orders.find((x) => x.id === Number(m[1]));
        if (!o) return bad("Order not found", 404);
        if (!["new", "preparing", "served", "paid", "cancelled"].includes(b.status)) return bad("Invalid status");
        o.status = b.status; o.updated_at = now(); save(); return json({ ok: true });
      }


      if (path === "/api/admin/reset" && method === "POST") { db = fresh(); save(); setSess(null); return json({ ok: true }); }
      if (path === "/api/admin/demo" && method === "POST") {
        const people = [["Ravi Kumar", "9876501234"], ["Anita Reddy", "9876505678"], ["Suresh Babu", "9876509012"]];
        if (b.action === "clear") {
          db.orders = db.orders.filter((o) => o.note !== "Demo");
          db.users = db.users.filter((x) => !(x.role === "customer" && people.some((p) => p[1] === x.identifier)));
        } else {
          people.forEach(([n, ph]) => { if (!db.users.find((x) => x.identifier === ph)) db.users.push({ id: db.seq.u++, name: n, identifier: ph, pw: hash("demo1234"), role: "customer", created_at: now() }); });
          const custs = db.users.filter((x) => x.role === "customer" && people.some((p) => p[1] === x.identifier));
          const pool = db.items.filter((i) => i.available);
          let sd = 7; const rnd = () => { sd = (sd * 9301 + 49297) % 233280; return sd / 233280; };
          const made = [];
          for (let k = 0; k < 18 && pool.length; k++) {
            const day = Math.floor(rnd() * 7), when = new Date(Date.now() - day * 864e5 - Math.floor(rnd() * 8) * 36e5);
            const lines = [], seen = new Set(); const n = 1 + Math.floor(rnd() * 3);
            for (let q = 0; q < n; q++) { const it = pool[Math.floor(rnd() * pool.length)]; if (seen.has(it.id)) continue; seen.add(it.id); lines.push({ name: it.name, price: it.price, qty: 1 + Math.floor(rnd() * 3) }); }
            const method = rnd() < 0.5 ? "upi" : "cash";
            const status = day > 0 ? (rnd() < 0.9 ? "paid" : "cancelled") : ["new", "preparing", "served", "paid", "paid"][Math.floor(rnd() * 5)];
            const cu = rnd() < 0.7 ? custs[Math.floor(rnd() * custs.length)] : null;
            const ts = when.toISOString().slice(0, 19).replace("T", " ");
            made.push({ table_no: String(1 + Math.floor(rnd() * 10)), user_id: cu ? cu.id : null, customer: cu ? cu.name : "", note: "Demo", total: lines.reduce((a, l) => a + l.price * l.qty, 0), status, created_at: ts, updated_at: ts, lines, payment_method: method, payment_ref: method === "upi" && status === "paid" ? "DEMO" + Math.floor(100000 + rnd() * 899999) : "" });
          }
          made.sort((a, b) => (a.created_at < b.created_at ? -1 : 1)).forEach((o) => { o.id = db.seq.o++; db.orders.push(o); });
          if (!db.settings.upi_id) db.settings.upi_id = "verrudhaba@okaxis";
        }
        save(); return json({ ok: true });
      }
      if (path === "/api/admin/payments") {
        const mm = q.get("method"), live = db.orders.filter((o) => o.status !== "cancelled");
        const rows = live.filter((o) => !["upi", "cash"].includes(mm) || (o.payment_method || "cash") === mm).slice().reverse().slice(0, 200)
          .map((o) => ({ id: o.id, table_no: o.table_no, customer: o.customer, phone: o.phone || "", total: o.total, status: o.status, payment_method: o.payment_method || "cash", payment_ref: o.payment_ref || "", created_at: o.created_at }));
        const summary = ["upi", "cash"].map((k) => { const os = live.filter((o) => (o.payment_method || "cash") === k); return { method: k, n: os.length, received: os.filter((o) => o.status === "paid").reduce((a, o) => a + o.total, 0), pending: os.filter((o) => o.status !== "paid").reduce((a, o) => a + o.total, 0) }; });
        return json({ rows, summary });
      }
      if (path === "/api/admin/stats") {
        const day = (iso) => new Date(iso.replace(" ", "T") + "Z").toLocaleDateString("en-CA");
        const todayS = new Date().toLocaleDateString("en-CA");
        const live = db.orders.filter((o) => o.status !== "cancelled");
        const paid = db.orders.filter((o) => o.status === "paid");
        const open = db.orders.filter((o) => ["new", "preparing", "served"].includes(o.status));
        const sum = (l) => l.reduce((a, o) => a + o.total, 0);
        const last7 = []; for (let i = 6; i >= 0; i--) { const d = new Date(Date.now() - i * 864e5).toLocaleDateString("en-CA"); const l = live.filter((o) => day(o.created_at) === d); last7.push({ date: d, orders: l.length, sales: sum(l.filter((o) => o.status === "paid")) }); }
        const bm = {}; paid.forEach((o) => { const k = o.payment_method || "cash"; bm[k] = bm[k] || { method: k, orders: 0, amount: 0 }; bm[k].orders++; bm[k].amount += o.total; });
        const tp = {}; const cutoff = Date.now() - 30 * 864e5;
        live.filter((o) => new Date(o.created_at.replace(" ", "T") + "Z").getTime() >= cutoff).forEach((o) => o.lines.forEach((l) => { tp[l.name] = tp[l.name] || { name: l.name, qty: 0, amount: 0 }; tp[l.name].qty += l.qty; tp[l.name].amount += l.qty * l.price; }));
        return json({ today_orders: live.filter((o) => day(o.created_at) === todayS).length, today_sales: sum(paid.filter((o) => day(o.created_at) === todayS)), pending_orders: open.length, pending_amount: sum(open), paid_orders: paid.length, all_time_sales: sum(paid), customers: db.users.filter((x) => x.role === "customer").length, menu_items: db.items.length, by_method: Object.values(bm), top_items: Object.values(tp).sort((a, b) => b.qty - a.qty).slice(0, 5), last7 });
      }
      if (path === "/api/admin/customers") {
        const rows = db.users.filter((x) => x.role === "customer").map((c) => { const os = db.orders.filter((o) => o.user_id === c.id); return { id: c.id, name: c.name, phone: c.identifier, created_at: c.created_at || now(), orders: os.length, spent: os.filter((o) => o.status !== "cancelled").reduce((a, o) => a + o.total, 0), last_order: os.length ? os[os.length - 1].created_at : null }; }).sort((a, b) => b.spent - a.spent);
        const g = db.orders.filter((o) => !o.user_id && o.status !== "cancelled");
        return json({ customers: rows, guest: { n: g.length, s: g.reduce((a, o) => a + o.total, 0) } });
      }
      if (path === "/api/admin/settings") {
        if (method === "PUT") {
          const restaurant = str(b.restaurant, 40); let wa = String(b.whatsapp || "").replace(/\D/g, ""); if (wa.length === 10) wa = "91" + wa;
          const upi = str(b.upi_id, 60), upiName = str(b.upi_name, 40);
          if (!restaurant) return bad("Enter the restaurant name");
          if (!/^\d{11,15}$/.test(wa)) return bad("Enter the WhatsApp number (10 digits, or with country code)");
          if (upi && !/^[A-Za-z0-9._-]{2,}@[A-Za-z][A-Za-z0-9.-]{1,}$/.test(upi)) return bad("UPI ID looks wrong. It should look like name@bank");
          db.settings = { restaurant, whatsapp: wa, upi_id: upi, upi_name: upiName || restaurant }; save();
        }
        return json(db.settings);
      }
      if (path === "/api/admin/password" && method === "POST") {
        if (u.pw !== hash(typeof b.current === "string" ? b.current : "")) return bad("Current password is wrong", 401);
        if (typeof b.next !== "string" || b.next.length < 8) return bad("New password must be at least 8 characters");
        u.pw = hash(b.next); save(); return json({ ok: true });
      }
      if ((m = path.match(/^\/api\/admin\/export\/(orders|customers|menu)$/))) {
        const cell = (v) => { v = String(v == null ? "" : v); if (/^[=+\-@\t\r]/.test(v)) v = "'" + v; return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
        let cols, rows;
        if (m[1] === "orders") { cols = ["order_no", "created_at", "table", "customer", "status", "payment_method", "payment_ref", "total", "items", "note"]; rows = db.orders.map((o) => ({ order_no: o.id, created_at: o.created_at, table: o.table_no, customer: o.customer, status: o.status, payment_method: o.payment_method || "cash", payment_ref: o.payment_ref || "", total: o.total, items: o.lines.map((l) => l.name + " x" + l.qty).join("; "), note: o.note })); }
        else if (m[1] === "customers") { cols = ["name", "phone", "orders", "spent"]; rows = db.users.filter((x) => x.role === "customer").map((c) => { const os = db.orders.filter((o) => o.user_id === c.id); return { name: c.name, phone: c.identifier, orders: os.length, spent: os.filter((o) => o.status !== "cancelled").reduce((a, o) => a + o.total, 0) }; }); }
        else { cols = ["category", "name", "description", "price", "type", "available"]; rows = db.items.map((i) => ({ category: (db.cats.find((c) => c.id === i.category_id) || {}).name, name: i.name, description: i.description, price: i.price, type: i.veg ? "veg" : "non-veg", available: i.available ? "yes" : "no" })); }
        const csv = "\\ufeff" + [cols.join(",")].concat(rows.map((r) => cols.map((c) => cell(r[c])).join(","))).join("\\n");
        return new Response(csv, { status: 200, headers: { "Content-Type": "text/csv" } });
      }
      if (path === "/api/admin/menu") return json({ categories: loadMenu() });
      if (path === "/api/admin/categories" && method === "POST") {
        const name = str(b.name, 40); if (!name) return bad("Category name is required");
        const c = { id: db.seq.c++, name, emoji: str(b.emoji, 8), position: db.cats.reduce((x, y) => Math.max(x, y.position), -1) + 1 };
        db.cats.push(c); save(); return json({ id: c.id }, 201);
      }
      if ((m = path.match(/^\/api\/admin\/categories\/(\d+)$/))) {
        const c = db.cats.find((x) => x.id === Number(m[1])); if (!c) return bad("Category not found", 404);
        if (method === "PATCH") { const n = b.name !== undefined ? str(b.name, 40) : c.name; if (!n) return bad("Category name is required"); c.name = n; if (b.emoji !== undefined) c.emoji = str(b.emoji, 8); save(); return json({ ok: true }); }
        if (method === "DELETE") { db.cats = db.cats.filter((x) => x !== c); db.items = db.items.filter((i) => i.category_id !== c.id); save(); return json({ ok: true }); }
      }
      if (path === "/api/admin/items" && method === "POST") {
        const r = readItem(b, { category_id: null, name: "", description: "", price: 0, veg: 1, available: 1 }); if (r.error) return bad(r.error);
        const it = Object.assign({ id: db.seq.i++, position: db.items.filter((i) => i.category_id === r.f.category_id).length }, r.f);
        db.items.push(it); save(); return json({ id: it.id }, 201);
      }
      if ((m = path.match(/^\/api\/admin\/items\/(\d+)$/))) {
        const it = db.items.find((x) => x.id === Number(m[1])); if (!it) return bad("Item not found", 404);
        if (method === "PATCH") { const r = readItem(b, it); if (r.error) return bad(r.error); Object.assign(it, r.f); save(); return json({ ok: true }); }
        if (method === "DELETE") { db.items = db.items.filter((x) => x !== it); save(); return json({ ok: true }); }
      }
    }
    return bad("Not found", 404);
  }

  return handle;
};

(function () {
  var realFetch = window.fetch.bind(window), local = null, mode = null;
  // demo mode is only for trying the files on your own computer; a public site always uses the server
  var h = location.hostname;
  var canDemo = location.protocol === "file:" || h === "localhost" || h === "127.0.0.1" || /^(192\.168|10)\./.test(h);
  var probe = !canDemo ? Promise.resolve().then(function () { mode = "server"; }) : realFetch("/api/config", { credentials: "same-origin" })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (j) { mode = j && typeof j === "object" && "restaurant" in j ? "server" : "local"; })
    .catch(function () { mode = "local"; });
  window.fetch = function (url, opts) {
    if (typeof url === "string" && url.indexOf("/api/") === 0) {
      return probe.then(function () {
        if (mode === "server") return realFetch(url, opts);
        if (!local) local = window.__makeLocal();
        window.VD_LOCAL = true;
        try { return local(url, opts || {}); }
        catch (e) { return new Response('{"error":"Something went wrong"}', { status: 500, headers: { "Content-Type": "application/json" } }); }
      });
    }
    return realFetch(url, opts);
  };
  probe.then(function () {
    if (mode !== "local") return;
    function badge() {
      var d = document.createElement("div");
      d.textContent = "Demo mode: no server found. Data is saved in this browser only.";
      d.style.cssText = "position:fixed;top:6px;left:6px;z-index:30;max-width:70vw;padding:4px 10px;border-radius:999px;background:rgba(255,176,46,.16);border:1px dashed #ffb02e;color:#ffb02e;font:11px Poppins,system-ui,sans-serif;pointer-events:none";
      document.body.appendChild(d);
    }
    if (document.body) badge(); else document.addEventListener("DOMContentLoaded", badge);
  });
})();
