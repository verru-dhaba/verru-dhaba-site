require("dotenv").config();
const bcrypt = require("bcryptjs");
const { db } = require("../db");

const pw = process.argv[2];
if (!pw || pw.length < 8) {
  console.error("Usage: npm run set-admin-password -- <new password, at least 8 characters>");
  process.exit(1);
}
const res = db
  .prepare("UPDATE users SET password_hash = ? WHERE role = 'admin'")
  .run(bcrypt.hashSync(pw, 10));
console.log(res.changes ? "Admin password updated." : "No admin account found.");
