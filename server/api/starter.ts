// The Kanavoogle starter question set, from a school's side: teachers browse
// it, and school admins (or teachers) import questions into the school's own
// bank, where they wait for a teacher to approve them like any new question.
import { Router } from "express";
import { Types } from "mongoose";
import { skillLabel, type SkillKey } from "../db/constants";
import { AssessmentItemModel, StarterItemModel, appendAuditLog } from "../db/models";
import { currentUser, requireAuth, requireRole } from "../auth/session";
import { here } from "../tenancy/here";
import { ApiError } from "./data";

export const starterRoutes = Router();
const staff = [requireAuth(), requireRole("teacher", "school_admin")];

/** GET /api/starter-items: the published starter set, and which questions this school already has. */
starterRoutes.get("/starter-items", ...staff, async (_req, res) => {
  const items = await StarterItemModel.find({ published: true }).sort({ subject: 1, skill: 1, complexity: 1 }).lean();
  const imported = new Map(
    (await AssessmentItemModel.find({ school: here(), "origin.starterItem": { $in: items.map((i) => i._id) } }, { origin: 1, status: 1 }).lean()).map((i) => [String(i.origin?.starterItem), i]),
  );
  res.json({
    items: items.map((i) => ({
      id: i._id.toString(),
      subject: i.subject,
      skill: i.skill,
      skillLabel: skillLabel(i.skill as SkillKey),
      complexity: i.complexity,
      type: i.type,
      prompt: i.prompt,
      options: i.options.map((o) => ({ key: o.key, text: o.text })),
      imported: imported.has(String(i._id)),
      newerVersion: imported.has(String(i._id)) && (imported.get(String(i._id))?.origin?.version ?? 1) < (i.version ?? 1),
    })),
  });
});

/** POST /api/starter-items/import { ids?: string[] } (no ids: every published question not yet imported). */
starterRoutes.post("/starter-items/import", ...staff, async (req, res) => {
  const me = currentUser(req);
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.filter((id: unknown) => typeof id === "string" && Types.ObjectId.isValid(id)) : null;
  if (ids && ids.length === 0) throw new ApiError(400, "nothing_selected", "Choose at least one question");
  const items = await StarterItemModel.find({ published: true, ...(ids ? { _id: { $in: ids } } : {}) }).select("+answer").lean();
  const school = here();
  const already = new Set((await AssessmentItemModel.find({ school, "origin.starterItem": { $in: items.map((i) => i._id) } }, { origin: 1 }).lean()).map((i) => String(i.origin?.starterItem)));
  let added = 0;
  for (const item of items) {
    if (already.has(String(item._id))) continue;
    try {
      await AssessmentItemModel.create({
        school,
        subject: item.subject,
        skill: item.skill,
        complexity: item.complexity,
        type: item.type,
        prompt: item.prompt,
        options: item.options,
        answer: item.answer,
        points: item.points,
        source: "starter",
        status: "pending_review",
        createdBy: me._id,
        origin: { starterItem: item._id, version: item.version ?? 1 },
      });
      added += 1;
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error; // imported at the same moment by someone else
    }
  }
  await appendAuditLog({
    actor: me._id,
    actorRole: me.role,
    action: "starter.import",
    ip: req.ip,
    userAgent: req.get("user-agent"),
    status: "success",
    details: { label: `${added} starter question${added === 1 ? "" : "s"} imported for review` },
  });
  res.json({ added, skipped: items.length - added });
});
