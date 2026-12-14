// Outside services. Each one stays switched off until its keys are set in the environment.
const crypto = require("crypto");
const env = (k) => (process.env[k] || "").trim();
const money = (n) => "₹" + Number(n).toLocaleString("en-IN");

const RAZORPAY_ON = () => !!(env("RAZORPAY_KEY_ID") && env("RAZORPAY_KEY_SECRET"));
const WHATSAPP_API_ON = () => !!(env("WHATSAPP_TOKEN") && env("WHATSAPP_PHONE_ID") && env("WHATSAPP_TEMPLATE"));

const hmac = (secret, data) => crypto.createHmac("sha256", secret).update(data).digest("hex");
function sameText(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

async function razorpayCreateOrder(rupees) {
  const auth = Buffer.from(env("RAZORPAY_KEY_ID") + ":" + env("RAZORPAY_KEY_SECRET")).toString("base64");
  const r = await fetch("https://api.razorpay.com/v1/orders", {
    method: "POST",
    headers: { Authorization: "Basic " + auth, "Content-Type": "application/json" },
    body: JSON.stringify({ amount: rupees * 100, currency: "INR", payment_capture: 1 }),
    signal: AbortSignal.timeout(10000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.id) throw new Error("Razorpay: " + ((j.error && j.error.description) || r.status));
  return j.id;
}
const checkPaymentSignature = (orderId, paymentId, signature) =>
  sameText(hmac(env("RAZORPAY_KEY_SECRET"), orderId + "|" + paymentId), signature);
const checkWebhookSignature = (rawBody, signature) =>
  !!env("RAZORPAY_WEBHOOK_SECRET") && !!rawBody && sameText(hmac(env("RAZORPAY_WEBHOOK_SECRET"), rawBody), signature);

// Sends the order to the owner's WhatsApp using an approved message template with 6 variables.
async function sendWhatsAppOrder(to, o) {
  // template variables may not contain new lines, tabs or long runs of spaces
  const clean = (v, max) => String(v).replace(/\s+/g, " ").trim().slice(0, max) || "-";
  const items = o.items.map((i) => `${i.name} x ${i.qty}`).join(", ") + (o.note ? ` | Note: ${o.note}` : "");
  const values = [
    o.id,
    o.table_no,
    clean(items, 600),
    money(o.total),
    o.prepaid ? "PAID online" : o.payment_method === "upi" ? "UPI (check your UPI app)" : "Cash at counter",
    clean(o.phone, 15),
  ];
  const version = env("WHATSAPP_API_VERSION") || "v26.0";
  const r = await fetch(`https://graph.facebook.com/${version}/${env("WHATSAPP_PHONE_ID")}/messages`, {
    method: "POST",
    headers: { Authorization: "Bearer " + env("WHATSAPP_TOKEN"), "Content-Type": "application/json" },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to,
      type: "template",
      template: {
        name: env("WHATSAPP_TEMPLATE"),
        language: { code: env("WHATSAPP_TEMPLATE_LANG") || "en" },
        components: [{ type: "body", parameters: values.map((v) => ({ type: "text", text: String(v) })) }],
      },
    }),
    signal: AbortSignal.timeout(8000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.messages) throw new Error("WhatsApp: " + ((j.error && j.error.message) || r.status));
}

// MSG91 OTP API (needs a DLT-approved OTP template)
async function sendMsg91Otp(phone, code) {
  const q = new URLSearchParams({ template_id: env("MSG91_TEMPLATE_ID"), mobile: "91" + phone, otp: code, otp_expiry: "5" });
  const r = await fetch("https://control.msg91.com/api/v5/otp?" + q, {
    method: "POST",
    headers: { authkey: env("MSG91_AUTHKEY"), "Content-Type": "application/json" },
    signal: AbortSignal.timeout(10000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.type !== "success") throw new Error("MSG91: " + (j.message || r.status));
}

module.exports = {
  RAZORPAY_ON, WHATSAPP_API_ON, razorpayCreateOrder, checkPaymentSignature, checkWebhookSignature,
  sendWhatsAppOrder, sendMsg91Otp,
};
