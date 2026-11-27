// Account-based conversations. A conversation belongs to one user in one organisation and is
// about one dataset. Each turn is an Analysis row linked by conversationId.
// Row-Level Security limits every query to the current organisation AND the current user,
// and every query here also filters on both, so a missing context can never widen access.
const { withTenant } = require("../db/tenant");
const { recordAudit } = require("./audit.service");
const { paginate, pageMeta } = require("../utils/http");
const { notFound, unprocessable } = require("../utils/AppError");

const TITLE_MAX = 120;

function titleFromQuestion(question) {
  const text = String(question || "").trim().replace(/\s+/g, " ");
  return text.length > TITLE_MAX ? `${text.slice(0, TITLE_MAX - 3).trimEnd()}...` : text;
}

const datasetSummary = (d) => (d ? { id: d.id, name: d.name, available: d.deletedAt === null && d.status === "READY" } : null);

const conversationView = (c) => ({
  id: c.id,
  title: c.title,
  datasetId: c.datasetId,
  dataset: datasetSummary(c.dataset),
  createdAt: c.createdAt,
  updatedAt: c.updatedAt,
  turnCount: c._count ? c._count.analyses : undefined,
  lastTurn:
    c.analyses && c.analyses[0]
      ? { id: c.analyses[0].id, question: c.analyses[0].question, status: c.analyses[0].status, createdAt: c.analyses[0].createdAt }
      : null,
});

const ownWhere = (auth, id) => ({ id, organizationId: auth.organizationId, userId: auth.userId });

/** The caller's conversation or 404. Another user's or another organisation's id is also a 404. */
async function findOwnConversation(tx, auth, id) {
  const conversation = await tx.conversation.findFirst({ where: ownWhere(auth, id) });
  if (!conversation) throw notFound("Conversation not found");
  return conversation;
}

async function createConversation(auth, { datasetId, title }) {
  return withTenant(auth.organizationId, async (tx) => {
    const dataset = await tx.dataset.findFirst({
      where: { id: datasetId, organizationId: auth.organizationId, deletedAt: null },
      select: { id: true, name: true, status: true, deletedAt: true },
    });
    if (!dataset) throw notFound("Dataset not found");
    if (dataset.status !== "READY") throw unprocessable("The dataset is not ready for analysis");
    const created = await tx.conversation.create({
      data: { organizationId: auth.organizationId, userId: auth.userId, datasetId: dataset.id, title: title || null },
    });
    await recordAudit(tx, {
      organizationId: auth.organizationId,
      userId: auth.userId,
      action: "conversation.created",
      resourceType: "Conversation",
      resourceId: created.id,
      metadata: { datasetId: dataset.id },
    });
    return conversationView({ ...created, dataset, _count: { analyses: 0 }, analyses: [] });
  }, auth.userId);
}

async function listConversations(auth, query) {
  const { page, pageSize, skip, take } = paginate(query);
  return withTenant(auth.organizationId, async (tx) => {
    const where = {
      organizationId: auth.organizationId,
      userId: auth.userId,
      ...(query.datasetId ? { datasetId: query.datasetId } : {}),
    };
    const [items, total] = await Promise.all([
      tx.conversation.findMany({
        where,
        orderBy: { updatedAt: "desc" },
        skip,
        take,
        include: {
          dataset: { select: { id: true, name: true, status: true, deletedAt: true } },
          _count: { select: { analyses: true } },
          analyses: { orderBy: { createdAt: "desc" }, take: 1, select: { id: true, question: true, status: true, createdAt: true } },
        },
      }),
      tx.conversation.count({ where }),
    ]);
    return { items: items.map(conversationView), meta: pageMeta({ page, pageSize }, total) };
  }, auth.userId);
}

/** The conversation with every turn in order, each turn in the same shape as GET /analysis/:id. */
async function getConversation(auth, id, analysisView) {
  return withTenant(auth.organizationId, async (tx) => {
    const conversation = await tx.conversation.findFirst({
      where: ownWhere(auth, id),
      include: {
        dataset: { select: { id: true, name: true, status: true, deletedAt: true } },
        _count: { select: { analyses: true } },
      },
    });
    if (!conversation) throw notFound("Conversation not found");
    const turns = await tx.analysis.findMany({
      where: { conversationId: conversation.id, organizationId: auth.organizationId },
      orderBy: { createdAt: "asc" },
      include: { result: true, followUpOf: { select: { id: true, question: true } } },
    });
    return { ...conversationView({ ...conversation, analyses: [...turns].reverse() }), turns: turns.map(analysisView) };
  }, auth.userId);
}

async function renameConversation(auth, id, { title }) {
  return withTenant(auth.organizationId, async (tx) => {
    await findOwnConversation(tx, auth, id);
    const result = await tx.conversation.updateMany({ where: ownWhere(auth, id), data: { title } });
    if (result.count !== 1) throw notFound("Conversation not found");
    const updated = await tx.conversation.findFirst({
      where: ownWhere(auth, id),
      include: {
        dataset: { select: { id: true, name: true, status: true, deletedAt: true } },
        _count: { select: { analyses: true } },
        analyses: { orderBy: { createdAt: "desc" }, take: 1, select: { id: true, question: true, status: true, createdAt: true } },
      },
    });
    return conversationView(updated);
  }, auth.userId);
}

/**
 * Deletes the conversation. Its analyses stay as organisation records (they cannot be deleted)
 * and are unlinked by the foreign key (ON DELETE SET NULL). Reports made from them are kept.
 */
async function deleteConversation(auth, id) {
  return withTenant(auth.organizationId, async (tx) => {
    const conversation = await findOwnConversation(tx, auth, id);
    const result = await tx.conversation.deleteMany({ where: ownWhere(auth, conversation.id) });
    if (result.count !== 1) throw notFound("Conversation not found");
    await recordAudit(tx, {
      organizationId: auth.organizationId,
      userId: auth.userId,
      action: "conversation.deleted",
      resourceType: "Conversation",
      resourceId: conversation.id,
    });
    return { id: conversation.id, deleted: true };
  }, auth.userId);
}

module.exports = {
  createConversation,
  listConversations,
  getConversation,
  renameConversation,
  deleteConversation,
  findOwnConversation,
  titleFromQuestion,
};
