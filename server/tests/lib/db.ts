// Test helpers for the database. Never point tests at a real school's database.
import mongoose from "../../db/mongoose";

/** Drops every collection (test databases only). */
export async function wipeDatabase() {
  if (process.env.NODE_ENV === "production" && process.env.ALLOW_WIPE !== "yes") throw new Error("Refusing to wipe a production database");
  const db = mongoose.connection.db!;
  for (const c of await db.listCollections().toArray()) await db.collection(c.name).drop();
}
