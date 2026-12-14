(function () {
  const $ = (id) => document.getElementById(id);
  const money = (n) => "₹" + Number(n).toLocaleString("en-IN");
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  async function api(url, opts) {
    const r = await fetch(url, Object.assign({ headers: { "Content-Type": "application/json" }, credentials: "same-origin" }, opts));
    let data = {};
    try { data = await r.json(); } catch (_) {}
    if (!r.ok) { const e = new Error(data.error || "Something went wrong"); e.status = r.status; throw e; }
    return data;
  }

  // ---------- table number from link: ?table=5 ----------
  const params = new URLSearchParams(location.search);
  let table = (params.get("table") || params.get("t") || "").replace(/[^A-Za-z0-9]/g, "").slice(0, 4);
  try {
    if (table) sessionStorage.setItem("vd_table", table);
    else table = sessionStorage.getItem("vd_table") || "";
  } catch (_) {}
  $("tableNo").textContent = table || "?";
  if (!table) $("tableChip").style.opacity = ".7";

  // ---------- state ----------
  let config = { requireLogin: false };
  let user = null;
  const cart = {}; // id -> qty
  const byId = {};

  const totals = () => {
    let count = 0, sum = 0;
    for (const id in cart) { count += cart[id]; sum += cart[id] * byId[id].price; }
    return { count, sum };
  };

  // ---------- floating spices ----------
  const spiceBox = document.querySelector(".spices");
  const icons = ["🌶️", "🧄", "🌿", "🧅", "✨", "🫚"];
  for (let i = 0; i < 12; i++) {
    const s = document.createElement("span");
    s.className = "spice";
    s.textContent = icons[i % icons.length];
    s.style.left = Math.random() * 100 + "%";
    s.style.fontSize = 14 + Math.random() * 16 + "px";
    s.style.animationDuration = 14 + Math.random() * 14 + "s";
    s.style.animationDelay = -Math.random() * 20 + "s";
    spiceBox.appendChild(s);
  }

  // ---------- toast ----------
  let toastTimer;
  function toast(msg) {
    const t = $("toast");
    t.textContent = msg;
    t.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove("show"), 2400);
  }

  // ---------- render menu ----------
  const menuEl = $("menu");
  const tabsEl = $("tabs");
  let io, spy;

  function renderMenu(categories) {
    menuEl.innerHTML = "";
    tabsEl.innerHTML = "";
    Object.keys(byId).forEach((k) => delete byId[k]);

    if (!categories.length) {
      menuEl.innerHTML = `<p class="state-msg">The menu is empty right now.</p>`;
      return;
    }

    categories.forEach((cat, ci) => {
      const tab = document.createElement("button");
      tab.className = "tab" + (ci === 0 ? " active" : "");
      tab.textContent = (cat.emoji ? cat.emoji + " " : "") + cat.name;
      tab.dataset.target = "c" + cat.id;
      tab.addEventListener("click", () => document.getElementById("sec-c" + cat.id).scrollIntoView({ behavior: "smooth" }));
      tabsEl.appendChild(tab);

      const sec = document.createElement("section");
      sec.className = "section";
      sec.id = "sec-c" + cat.id;
      sec.innerHTML = `<h2><span>${esc(cat.emoji || "")}</span>${esc(cat.name)}</h2>`;
      cat.items.forEach((it) => {
        byId[it.id] = it;
        const row = document.createElement("div");
        row.className = "item" + (it.available ? "" : " out");
        row.id = "item-" + it.id;
        row.innerHTML = `
          <div class="item-info">
            <div class="item-name"><i class="mark ${it.veg ? "" : "nv"}"></i>${esc(it.name)}</div>
            <p class="item-desc">${esc(it.description)}</p>
            <span class="price">${money(it.price)}</span>
          </div>
          <div class="ctrl" data-ctrl="${it.id}"></div>`;
        sec.appendChild(row);
      });
      menuEl.appendChild(sec);
    });

    // drop cart lines for items that vanished or sold out
    Object.keys(cart).forEach((id) => { if (!byId[id] || !byId[id].available) delete cart[id]; });
    Object.keys(byId).forEach((id) => renderCtrl(id));

    if (io) io.disconnect();
    io = new IntersectionObserver((entries) => {
      entries.forEach((e) => {
        if (e.isIntersecting) {
          const idx = [...e.target.parentElement.querySelectorAll(".item")].indexOf(e.target);
          e.target.style.transitionDelay = Math.min(idx, 4) * 70 + "ms";
          e.target.classList.add("in");
          io.unobserve(e.target);
        }
      });
    }, { threshold: 0.12 });
    document.querySelectorAll(".item").forEach((el) => io.observe(el));

    if (spy) spy.disconnect();
    spy = new IntersectionObserver((entries) => {
      entries.forEach((e) => {
        if (e.isIntersecting) {
          const id = e.target.id.replace("sec-", "");
          document.querySelectorAll(".tab").forEach((t) => {
            const on = t.dataset.target === id;
            t.classList.toggle("active", on);
            if (on) t.scrollIntoView({ inline: "center", block: "nearest", behavior: "smooth" });
          });
        }
      });
    }, { rootMargin: "-30% 0px -60% 0px" });
    document.querySelectorAll(".section").forEach((s) => spy.observe(s));

    updateBar(false);
  }

  // ---------- item controls ----------
  function renderCtrl(id, bumpQty) {
    const box = document.querySelector(`[data-ctrl="${id}"]`);
    if (!box) return;
    const it = byId[id];
    const qty = cart[id] || 0;
    document.getElementById("item-" + id).classList.toggle("has", qty > 0);
    if (!it.available) { box.innerHTML = `<span class="soldout">SOLD OUT</span>`; return; }
    if (!qty) {
      box.innerHTML = `<button class="add-btn" data-add="${id}">ADD</button>`;
    } else if (box.querySelector(".stepper")) {
      const q = box.querySelector(".q");
      q.textContent = qty;
      if (bumpQty) { q.classList.remove("bump"); void q.offsetWidth; q.classList.add("bump"); }
    } else {
      box.innerHTML = `<div class="stepper"><button data-dec="${id}" aria-label="Remove one">−</button><span class="q">${qty}</span><button data-inc="${id}" aria-label="Add one">+</button></div>`;
    }
  }

  function change(id, delta, srcEl) {
    const next = (cart[id] || 0) + delta;
    if (next > 50) return toast("Maximum 50 of one item");
    if (next <= 0) delete cart[id]; else cart[id] = next;
    renderCtrl(id, true);
    updateBar(delta > 0);
    renderSheet();
    if (delta > 0 && srcEl) flyToCart(srcEl);
  }

  function ripple(btn, ev) {
    const r = btn.getBoundingClientRect();
    const s = document.createElement("span");
    s.className = "ripple";
    const size = Math.max(r.width, r.height);
    s.style.width = s.style.height = size + "px";
    s.style.left = (ev.clientX - r.left - size / 2) + "px";
    s.style.top = (ev.clientY - r.top - size / 2) + "px";
    btn.appendChild(s);
    setTimeout(() => s.remove(), 600);
  }

  function flyToCart(from) {
    const a = from.getBoundingClientRect();
    const b = $("cartBar").getBoundingClientRect();
    const dot = document.createElement("div");
    dot.className = "fly";
    dot.style.left = a.left + a.width / 2 - 8 + "px";
    dot.style.top = a.top + a.height / 2 - 8 + "px";
    document.body.appendChild(dot);
    requestAnimationFrame(() => {
      dot.style.transform = `translate(${b.left + 34 - a.left - a.width / 2}px, ${b.top + b.height / 2 - a.top - a.height / 2}px) scale(.3)`;
      dot.style.opacity = ".2";
    });
    setTimeout(() => dot.remove(), 750);
  }

  menuEl.addEventListener("click", (e) => {
    const add = e.target.closest("[data-add]");
    const inc = e.target.closest("[data-inc]");
    const dec = e.target.closest("[data-dec]");
    if (add) { ripple(add, e); change(add.dataset.add, 1, add); }
    else if (inc) change(inc.dataset.inc, 1, inc);
    else if (dec) change(dec.dataset.dec, -1);
  });

  // ---------- cart bar ----------
  function updateBar(animate) {
    const { count, sum } = totals();
    $("badge").textContent = count;
    $("cartCount").textContent = count + (count === 1 ? " item" : " items");
    $("cartTotal").textContent = money(sum);
    $("sheetTotal").textContent = money(sum);
    if ($("sheet").classList.contains("show")) refreshPay();
    $("cartBar").classList.toggle("show", count > 0);
    if (animate) {
      const bar = $("cartBar");
      bar.classList.remove("pulse"); void bar.offsetWidth; bar.classList.add("pulse");
      const bd = $("badge");
      bd.classList.remove("pop"); void bd.offsetWidth; bd.classList.add("pop");
    }
    if (count === 0) closeSheet();
  }

  // ---------- payment ----------
  function qrSvg(text) {
    const q = qrcode(0, "M"); q.addData(text); q.make();
    const n = q.getModuleCount(), m = 2, cell = 6, size = (n + m * 2) * cell;
    let d = "";
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) d += `M${(c + m) * cell} ${(r + m) * cell}h${cell}v${cell}h-${cell}z`;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" role="img" aria-label="UPI QR code"><rect width="${size}" height="${size}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
  }
  const payOnline = () => !!(config.payments && config.payments.online) && payMethod() === "upi";
  function setLabel() {
    if (sending) return;
    $("waLabel").textContent = config.requireLogin && !user ? "Log in to order"
      : payOnline() ? "Pay " + money(totals().sum) + " & order"
      : config.autoWhatsApp ? "Place order" : "Order on WhatsApp";
  }
  const payMethod = () => { const r = document.querySelector('input[name="pm"]:checked'); return r && !$("payBox").hidden ? r.value : "cash"; };
  function refreshPay() {
    const p = config.payments;
    $("payBox").hidden = !(p && (p.upi || p.online));
    setLabel();
    if (!p || !(p.upi || p.online)) return;
    if (p.online) $("upiLabel").textContent = "📲 Pay online now (UPI QR, GPay, PhonePe)";
    const upi = payMethod() === "upi";
    $("upiBox").hidden = !upi || p.online; // the manual UPI box is only used without online payment
    if (!upi || p.online) return;
    const { sum } = totals();
    const tbl = table || $("tableInput").value.trim();
    const link = `upi://pay?pa=${encodeURIComponent(p.upiId)}&pn=${encodeURIComponent(p.upiName)}&am=${sum.toFixed(2)}&cu=INR&tn=${encodeURIComponent("Table " + (tbl || "?"))}`;
    $("upiPay").href = link;
    $("upiPay").textContent = "Pay " + money(sum) + " with UPI app";
    try { $("upiQr").innerHTML = qrSvg(link); } catch (_) { $("upiQr").innerHTML = ""; }
  }
  document.querySelectorAll('input[name="pm"]').forEach((r) => r.addEventListener("change", refreshPay));
  $("tableInput").addEventListener("input", () => { if (payMethod() === "upi") refreshPay(); });

  // ---------- sheet ----------
  function renderSheet() {
    const list = $("orderList");
    const ids = Object.keys(cart);
    if (!ids.length) { list.innerHTML = `<li class="empty">Your order is empty</li>`; return; }
    list.innerHTML = ids.map((id) => {
      const it = byId[id];
      return `<li class="order-row">
        <div><div class="nm">${esc(it.name)}</div><div class="sub">${money(it.price)} each</div></div>
        <div class="stepper"><button data-sdec="${id}">−</button><span class="q">${cart[id]}</span><button data-sinc="${id}">+</button></div>
        <div class="amt">${money(it.price * cart[id])}</div>
      </li>`;
    }).join("");
  }
  $("orderList").addEventListener("click", (e) => {
    const i = e.target.closest("[data-sinc]");
    const d = e.target.closest("[data-sdec]");
    if (i) change(i.dataset.sinc, 1);
    if (d) change(d.dataset.sdec, -1);
  });

  function openSheet() {
    renderSheet();
    $("orderErr").textContent = "";
    $("tableRow").classList.toggle("show", !table);
    setLabel();
    refreshPay();
    $("overlay").classList.add("show");
    $("sheet").classList.add("show");
    $("sheet").setAttribute("aria-hidden", "false");
    document.body.classList.add("lock");
  }
  function closeSheet() {
    $("overlay").classList.remove("show");
    $("sheet").classList.remove("show");
    $("sheet").setAttribute("aria-hidden", "true");
    document.body.classList.remove("lock");
  }
  $("cartBar").addEventListener("click", openSheet);
  $("closeSheet").addEventListener("click", closeSheet);
  $("overlay").addEventListener("click", closeSheet);

  // ---------- place order: save to database, then open WhatsApp ----------
  let sending = false;
  $("waBtn").addEventListener("click", async () => {
    if (sending) return;
    const { count } = totals();
    if (!count) return toast("Add something first");

    if (config.requireLogin && !user) {
      location.href = "login.html?next=" + encodeURIComponent(location.pathname + location.search);
      return;
    }

    const tbl = table || $("tableInput").value.trim();
    if (!/^[A-Za-z0-9]{1,4}$/.test(tbl)) {
      $("tableInput").focus();
      $("orderErr").textContent = "Please enter your table number";
      return;
    }

    sending = true;
    const btn = $("waBtn");
    btn.disabled = true;
    $("waLabel").textContent = "Sending…";
    $("orderErr").textContent = "";
    const body = {
      table: tbl,
      note: $("note").value.trim(),
      phone: $("phoneInput").value.trim(),
      payment_method: payMethod(),
      payment_ref: payMethod() === "upi" ? $("upiRef").value.trim() : "",
      items: Object.keys(cart).map((id) => ({ id: Number(id), qty: cart[id] })),
    };
    try {
      if (payOnline()) {
        const start = await api("/api/pay/start", { method: "POST", body: JSON.stringify(body) });
        await openCheckout(start); // the sheet stays busy until payment succeeds or is closed
      } else {
        orderDone(await api("/api/orders", { method: "POST", body: JSON.stringify(body) }));
      }
    } catch (e) {
      if (e.status === 401) { location.href = "login.html?next=" + encodeURIComponent(location.pathname + location.search); return; }
      $("orderErr").textContent = e.message;
      if (e.status === 409) loadMenu(); // menu changed, refresh it
    } finally {
      sending = false;
      btn.disabled = false;
      setLabel();
    }
  });

  function orderDone(data) {
    Object.keys(cart).forEach((k) => delete cart[k]);
    $("note").value = ""; $("upiRef").value = "";
    try { sessionStorage.setItem("vd_last_order", String(data.id)); } catch (_) {}
    Object.keys(byId).forEach((id) => renderCtrl(id));
    updateBar(false);
    if (data.sent) return toast("Order #" + data.id + " sent to the restaurant ✓");
    toast("Order #" + data.id + " placed. Opening WhatsApp…");
    window.location.href = data.waUrl; // same-tab navigation is not blocked by phone browsers
  }

  function loadCheckoutScript() {
    if (window.Razorpay) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = "https://checkout.razorpay.com/v1/checkout.js";
      s.onload = resolve;
      s.onerror = () => { s.remove(); reject(new Error("Could not open the payment page. Check your connection.")); };
      document.head.appendChild(s);
    });
  }

  async function openCheckout(start) {
    await loadCheckoutScript();
    await new Promise((resolve, reject) => {
      new window.Razorpay({
        key: start.key,
        order_id: start.orderId,
        amount: start.amount,
        currency: "INR",
        name: start.name,
        prefill: start.phone ? { contact: "+91" + start.phone } : {},
        theme: { color: "#1c1210" },
        handler: async (r) => {
          $("waLabel").textContent = "Confirming payment…";
          try {
            orderDone(await api("/api/pay/verify", { method: "POST", body: JSON.stringify(r) }));
            resolve();
          } catch (e) { reject(e); }
        },
        modal: { ondismiss: () => reject(new Error("Payment not completed. Your order has not been sent.")) },
      }).open();
    });
  }

  // ---------- load ----------
  async function loadMenu() {
    try {
      const { categories } = await api("/api/menu");
      renderMenu(categories);
    } catch (e) {
      menuEl.innerHTML = `<p class="state-msg">Could not load the menu. Check your connection and <a href="" style="color:var(--saffron)">try again</a>.</p>`;
    }
  }

  async function init() {
    try { config = await api("/api/config"); } catch (_) {}
    try {
      const me = await api("/api/auth/me");
      user = me.user;
      if (user && /^\d{10}$/.test(user.identifier || "") && !$("phoneInput").value) $("phoneInput").value = user.identifier;
    } catch (_) {}
    const a = $("acct");
    if (user && user.role === "admin") { a.textContent = "Dashboard"; a.href = "admin.html"; }
    else if (user) { a.textContent = "👤 " + user.name.split(" ")[0]; a.href = "orders.html"; }
    else { a.textContent = "Log in"; a.href = "login.html?next=" + encodeURIComponent(location.pathname + location.search); }
    await loadMenu();
  }
  init();

  // pick up price / stock changes made by the owner while the page is open
  document.addEventListener("visibilitychange", () => { if (!document.hidden && !sending) loadMenu(); });
})();
