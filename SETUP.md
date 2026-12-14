# Switching on real OTP, online payment and WhatsApp alerts

Each part switches on by itself once its values are added in **Render > your service > Environment**.
Until then the site keeps working the way it does today.

**Before taking real money:** move the service to a paid Render plan and add a disk mounted at `/var/data`.
On the free plan every restart erases orders, payment records, menu edits and dashboard settings.

## 1. OTP by SMS (MSG91)
1. Create an account at msg91.com and complete DLT registration (required in India; it needs business documents).
2. Create an OTP template with a 6-digit OTP and get it approved.
3. Add `SMS_PROVIDER` = `msg91`, `MSG91_AUTHKEY`, `MSG91_TEMPLATE_ID`.
4. Log in with your own mobile number to test.

Until this is done the site is in **test mode**: the code is shown on screen, so anyone can log in as any mobile number.
Set `REQUIRE_CUSTOMER_LOGIN` = `true` if every customer must verify by OTP before ordering.

## 2. Online payment (Razorpay)
1. Create a Razorpay account and complete KYC.
2. Start with **Test mode** keys: add `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET`.
3. In Razorpay > Webhooks add `https://verru-dhaba.onrender.com/api/pay/webhook`, event `order.paid`,
   choose a secret and add the same value as `RAZORPAY_WEBHOOK_SECRET`.
4. Make sure payments are captured automatically in Razorpay's settings.
5. Test an order, then replace the keys with **Live** keys (the live webhook is set up separately).

Refunds are done from the Razorpay dashboard. Cancelling an order on this site does not refund it.

## 3. WhatsApp alert to the owner (Meta WhatsApp Cloud API)
You need a sending number that is **not** the owner's number 9019934781.
1. At developers.facebook.com create a Business app and add WhatsApp. Verify the business and register the sending number.
2. In WhatsApp Manager create a **Utility** template, language English, named `new_order`, with this body:

```
New order received at Verru Dhaba.
Order number: {{1}}
Table: {{2}}
Items: {{3}}
Total: {{4}}
Payment: {{5}}
Customer mobile: {{6}}
Please check the dashboard.
```

3. Create a permanent access token (system user) with `whatsapp_business_messaging` permission.
4. Add `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_ID` (the Phone number ID, not the phone number), `WHATSAPP_TEMPLATE` = `new_order`.
   If Meta lists the template language as `en_US`, also add `WHATSAPP_TEMPLATE_LANG` = `en_US`.
5. The receiving number is the one in Dashboard > Settings.

Meta may charge for each message. If a message fails, the customer's WhatsApp opens instead and the
dashboard shows a warning on the order.

## Table QR codes
Dashboard > **QR codes**: enter `https://verru-dhaba.onrender.com`, the table range, then Make QR codes and Print.
