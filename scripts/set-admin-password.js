require("dotenv").config();
const bcrypt = require("bcryptjs");
const { db, ready } = require("../db");

const pw = process.argv[2];
if (!pw || pw.length < 8) {
  console.error("Usage: npm run set-admin-password -- <new password, at least 8 characters>");
  process.exit(1);
}
(async () => {
  await ready;
  const res = await db.run("UPDATE users SET password_hash = ? WHERE role = 'admin'", [bcrypt.hashSync(pw, 10)]);
  console.log(res.changes ? "Admin password updated." : "No admin account found.");
  await db.close();
})().catch((e) => { console.error(e.message); process.exit(1); });
