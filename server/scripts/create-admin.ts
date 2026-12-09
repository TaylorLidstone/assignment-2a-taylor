// Creates an admin account from the server console. Use it for the first
// Kanavoogle admin on a new installation (or use the setup code the server
// prints), or for a school admin who is locked out.
//
//   pnpm admin:create --platform --email ops@kanavoogle.com --first Sam --last Lee
//   pnpm admin:create --school RVS --email it@school.edu.au --first Sam --last Lee
//   pnpm admin:create --email <email> --reset-password      (any admin who is locked out)
//
// Prints a temporary password. At first sign-in the admin must choose a new
// password and set up two-factor authentication.
import "./load-env";
import { randomInt } from "node:crypto";
import { parseArgs } from "node:util";
import { connectToDatabase, disconnectFromDatabase } from "../db/connect";
import { SchoolModel, UserModel, appendAuditLog } from "../db/models";
import { platformWide } from "../db/plugins/tenant-scoped";
import { hashPassword } from "../security/password";

const ALPHABET = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const CONSOLE = platformWide("server console");

async function main() {
  const { values } = parseArgs({
    options: {
      email: { type: "string" },
      first: { type: "string" },
      last: { type: "string" },
      platform: { type: "boolean", default: false },
      school: { type: "string" },
      "reset-password": { type: "boolean", default: false },
    },
  });
  const email = values.email?.trim().toLowerCase();
  const creating = !values["reset-password"];
  if (!email || (creating && (!values.first || !values.last || values.platform === Boolean(values.school)))) {
    console.error("Usage: pnpm admin:create --platform --email <email> --first <first name> --last <last name>   (Kanavoogle admin)");
    console.error("       pnpm admin:create --school <wallet prefix or id> --email <email> --first <first> --last <last>   (school admin)");
    console.error("       pnpm admin:create --email <email> --reset-password   (an admin who is locked out)");
    process.exitCode = 1;
    return;
  }

  await connectToDatabase();
  const password = Array.from({ length: 16 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
  const existing = await UserModel.findOne({ email }, null, CONSOLE);

  if (!creating) {
    if (!existing || !["platform_admin", "school_admin"].includes(existing.role)) throw new Error(`No admin account with email ${email}`);
    await UserModel.updateOne(
      { _id: existing._id },
      {
        $set: { passwordHash: await hashPassword(password), mustChangePassword: true, failedLogins: 0, status: "active", "twoFactor.enabled": false },
        $unset: { lockedUntil: "", "twoFactor.secret": "", "twoFactor.pendingSecret": "", "twoFactor.lastUsedStep": "" },
      },
      CONSOLE,
    );
    await appendAuditLog({ school: existing.school ?? null, actorRole: "system", action: "user.password.reset", status: "warning", details: { label: `Admin reset from the server console: ${email}` } });
    console.log(`\nPassword and 2FA reset for ${email}.`);
  } else {
    if (existing) throw new Error(`An account with email ${email} already exists`);
    let schoolId = undefined;
    if (values.school) {
      const key = values.school.trim();
      const school = /^[a-f0-9]{24}$/i.test(key) ? await SchoolModel.findById(key) : await SchoolModel.findOne({ walletPrefix: key.toUpperCase() });
      if (!school) throw new Error(`No school with wallet prefix or id "${key}"`);
      schoolId = school._id;
    }
    const user = await UserModel.create({
      email,
      firstName: values.first!.trim(),
      lastName: values.last!.trim(),
      role: values.platform ? "platform_admin" : "school_admin",
      school: schoolId,
      passwordHash: await hashPassword(password),
      mustChangePassword: true,
    });
    const kind = values.platform ? "Kanavoogle admin" : "School admin";
    await appendAuditLog({ school: schoolId ?? null, actorRole: "system", action: "user.create", status: "success", resource: { type: "user", id: user._id.toString() }, details: { label: `${kind} created from the server console: ${email}` } });
    console.log(`\n${kind} created: ${user.firstName} ${user.lastName} <${email}>`);
  }
  console.log(`Temporary password: ${password}`);
  console.log("\nSign in at the app's address. You'll be asked to choose a new password and set up 2FA.");
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => disconnectFromDatabase());
