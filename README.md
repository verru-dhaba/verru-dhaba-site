# Verru Dhaba – QR menu with backend, database and login

Node.js + Express + SQLite (built into Node, needs **Node 22.13 or newer** — nothing to compile). No separate database server needed.

## Run
```
npm install
cp .env.example .env      # edit values
npm start
```
- Customer menu: http://localhost:3000/?table=5
- Admin dashboard: http://localhost:3000/admin
- On first run an admin account is created. Username is `admin`. If `ADMIN_PASSWORD` is empty in `.env`, a random password is printed in the console once.
- Change the admin password later: `npm run set-admin-password -- NewPassword123`

## What it does
- **Menu from the database.** Items, prices, categories and sold-out status are edited in the dashboard and show on the customer page immediately.
- **Orders are saved first, then WhatsApp opens** with the order text (table number, items, total, note). The owner sees the order in the dashboard even if the customer never sends the WhatsApp message.
- **Prices are taken from the database**, not from the browser, so they can't be changed by the customer.
- **Dashboard:** live orders (refresh every 8 s with a beep on new orders), status flow New → Preparing → Served → Paid (or Cancelled), past orders, add/edit/delete items and categories.
- **Login:** one login page for both. Customers sign up with mobile number and password and can see "My orders". The owner logs in with the admin username.
- Set `REQUIRE_CUSTOMER_LOGIN=true` in `.env` if customers must log in before ordering. Default is off so guests can order straight from the QR code.

## QR codes
One QR per table pointing to `https://your-domain/?table=1`, `?table=2`, and so on.

## Deploy
Needs a host that runs Node and keeps files on disk (Render with a disk, Railway with a volume, a VPS, etc.). On serverless hosts the SQLite file would be lost.
1. Set `COOKIE_SECURE=true` (site must use https), a strong `JWT_SECRET`, and `ADMIN_PASSWORD`.
2. If behind a proxy (most hosts), set `TRUST_PROXY=1` so rate limits count real visitor IPs.
3. Keep the `data/` folder (or set `DATA_DIR`). It holds the database. Back it up regularly.

## Files
- `server.js` API, auth, rules
- `db.js` tables and first-run seed
- `public/` pages: `index.html` menu, `login.html`, `orders.html`, `admin.html`

## Deploy on Render
1. Push this folder to a GitHub repository (`node_modules`, `data` and `.env` are already ignored).
2. In Render: New > Blueprint, pick the repository. Render reads `render.yaml`.
3. When asked, type a strong `ADMIN_PASSWORD`. Click Apply.
4. After the build, open the `https://….onrender.com` link. Admin: `/admin`, username `admin`.
5. Make QR codes: `https://….onrender.com/?table=1`, `?table=2`, and so on.

The Starter plan ($7/month at time of writing) includes the 1 GB disk that keeps the database. On the free plan there is no disk, so orders and menu edits reset whenever the service restarts, and it sleeps after 15 minutes idle. Free is fine only for a quick look.

## Quick start on a laptop
1. Install Node.js (LTS, version 22 or newer) from https://nodejs.org.
2. Windows: double-click `start-windows.bat`. Mac/Linux: run `./start-mac-linux.command`.
3. The browser opens the login page. Admin: username `admin`, password `admin12345` (set in `.env`, change it).
4. Menu: http://localhost:3000/?table=5   Dashboard: http://localhost:3000/admin

## Data entry and QR codes (admin dashboard)
- **Menu tab:** "+ Add many items" lets you paste the whole menu, one line per item: `Category, Item name, Price, v or n`. Single items and categories can also be added and edited one by one.
- **QR codes tab:** enter your public website link and a table range (for example 1 to 10), then Make QR codes and Print. Each code opens the menu for that table. The order goes to WhatsApp 9019934781 with the table number.
- The QR link must be a public address (your Render link). Codes made from `localhost` only work on your own computer.

## Payments and full dashboard
- **Payment at checkout:** customers choose Cash at counter or UPI. UPI appears after you enter your UPI ID in Dashboard > Settings. On a phone the "Pay with UPI app" button opens GPay, PhonePe or Paytm with the amount filled in. On a computer a QR code is shown. The customer can type the UPI transaction ID, and it goes to WhatsApp and the dashboard.
- **Payments are confirmed by you.** The site does not check with the bank. When the money shows in your UPI app, tap "Mark paid" on the order. Paid orders feed the sales numbers.
- **Dashboard tabs:** Overview (today's orders and sales, awaiting payment, 7-day sales chart, payments by Cash/UPI, top items, database counts, CSV downloads), Live orders, Past orders, Menu, Customers (accounts with orders and spend), QR codes, Settings (restaurant name, WhatsApp number, UPI ID, admin password).
- Older databases are upgraded automatically on start.

## Two ways to run it
1. **With the server (real use).** Run `start-windows.bat` (or `npm install` then `npm start`) and open http://localhost:3000. Data is saved in a database file and shared by everyone who visits.
2. **Without the server (demo, VS Code Live Server).** Open the folder in VS Code, right-click `public/index.html`, choose Open with Live Server. The pages notice that no server is running and use a database kept inside your browser instead. A small "Demo mode" tag shows at the top left. In Dashboard > Settings you can then load sample data to see every feature. Data in this mode stays in that one browser, and orders from other phones will not reach it.

## OTP login, WhatsApp confirmation

- **OTP login:** customers enter their mobile number, get a 6-digit code (valid 5 minutes, 5 tries, 30 s between resends), and are logged in. New numbers get an account automatically. The owner/admin always logs in with the password tab.
- **Test mode (default):** with no `SMS_PROVIDER` the code is shown on the login page and printed in the terminal, so anyone could log in as any number. Fine for trying it out; before real customers use it, set `SMS_PROVIDER=fast2sms` (+ `FAST2SMS_KEY`) or `twilio` (+ `TWILIO_SID`, `TWILIO_TOKEN`, `TWILIO_FROM`) in `.env`. The SMS code paths could not be tested without real accounts, so send yourself a test OTP first.
- **Order to WhatsApp:** the customer's order (table, items, total, payment, phone) opens in WhatsApp to the restaurant number. In the dashboard's Live orders, **💬 Confirm on WhatsApp** opens a ready reply to the customer's number and moves the order to *preparing*.

## Payments tab

Dashboard → **Payments** lists every UPI and cash order with its UPI reference, amount and status, plus totals (UPI received / waiting, cash received / to collect). Check your UPI app, then press **Mark paid**.
