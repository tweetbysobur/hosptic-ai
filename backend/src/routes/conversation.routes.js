const express = require("express");
const controller = require("../controllers/conversation.controller");
const { authenticate } = require("../middleware/auth");
const { requirePermission } = require("../middleware/rbac");
const { validate } = require("../middleware/validate");
const v = require("../validators/conversation.validator");

// Conversations are private to their creator. Turns are added with POST /analysis and a conversationId.
const router = express.Router();
router.use(authenticate);

router.post("/", requirePermission("conversations:create"), validate(v.createConversationSchema), controller.create);
router.get("/", requirePermission("conversations:read"), validate(v.listConversationQuery, "query"), controller.list);
router.get("/:id", requirePermission("conversations:read"), validate(v.idParams, "params"), controller.get);
router.patch(
  "/:id",
  requirePermission("conversations:read"),
  validate(v.idParams, "params"),
  validate(v.renameConversationSchema),
  controller.rename
);
router.delete("/:id", requirePermission("conversations:read"), validate(v.idParams, "params"), controller.remove);

module.exports = router;
