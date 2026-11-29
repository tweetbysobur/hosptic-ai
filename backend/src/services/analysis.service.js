const { withTenant } = require("../db/tenant");
const { findActiveDataset, loadStoredTable } = require("./dataset.service");
const { recordAudit } = require("./audit.service");
const { recommendAnalysis } = require("../ai/intent.service");
const { interpretResults } = require("../ai/interpretation.service");
const { runAnalysis, METHOD_NAMES } = require("../analytics/engine");
const { AnalysisError } = require("../analytics/errors");
const { AppError, notFound, conflict, unprocessable } = require("../utils/AppError");
const { paginate, pageMeta } = require("../utils/http");
const logger = require("../utils/logger");
const { findOwnConversation, titleFromQuestion } = require("./conversation.service");

// Earlier turns sent to the model as context. Questions, methods and column names only.
const MAX_CONTEXT_TURNS = 3;

const AI_DISCLOSURE = {
  provider: "Z.ai",
  dataSent:
    "Question text, column names, inferred types, missing percentages, category labels (up to 15 per column) and aggregate statistics. No row-level values and no columns flagged as personal data.",
  note: "Statistics are calculated by deterministic code. The AI selects the method and writes the explanation.",
};

// AnalysisError and AppError messages are written for users. Anything else is replaced.
function safeErrorMessage(err) {
  if (err instanceof AnalysisError || err instanceof AppError) return err.message;
  return "The analysis failed due to an internal error";
}

const analysisView = (a) => ({
  id: a.id,
  status: a.status,
  question: a.question,
  analysisType: a.analysisType,
  datasetId: a.datasetId,
  userId: a.userId,
  conversationId: a.conversationId || null,
  followUpOfId: a.followUpOfId || null,
  // Present for turns in a conversation: whether earlier turns shaped this question.
  context: a.conversationId
    ? {
        followUp: Boolean(a.followUpOfId),
        basedOn: a.followUpOf ? { id: a.followUpOf.id, question: a.followUpOf.question } : null,
        separateAnalysis: !a.followUpOfId,
      }
    : null,
  createdAt: a.createdAt,
  updatedAt: a.updatedAt,
  errorMessage: a.status === "FAILED" ? a.errorMessage : undefined,
  methodology: a.result ? a.result.methodology : null,
  results: a.result ? a.result.statisticalResults : null,
  interpretation: a.result ? a.result.interpretation : null,
  assumptions: a.result ? a.result.assumptions : [],
  limitations: a.result ? a.result.limitations : [],
  visualizationData: a.result ? a.result.visualizationData : null,
});

// A serverless function stops after 300 seconds (vercel.json maxDuration). An analysis still marked
// PROCESSING well after that was cut off and will never finish, so it may be retried.
const { visibleTo } = require("./visibility");
const STALE_PROCESSING_MS = 6 * 60 * 1000;
const isStale = (analysis) => Date.now() - new Date(analysis.updatedAt).getTime() > STALE_PROCESSING_MS;

/**
 * Visibility is decided here, never by the request: private inside a conversation and in a personal
 * (Hosptic Public) workspace, organisation-wide otherwise. It never changes afterwards.
 */
async function visibilityFor(tx, auth, conversation) {
  if (conversation) return "PRIVATE";
  const workspace = await tx.organization.findUnique({ where: { id: auth.organizationId }, select: { kind: true } });
  return workspace && workspace.kind === "PROVIDER" ? "ORGANIZATION" : "PRIVATE";
}

async function createAnalysis(auth, { datasetId, question, conversationId }) {
  const analysis = await withTenant(
    auth.organizationId,
    async (tx) => {
      const dataset = await findActiveDataset(tx, auth, datasetId);
      if (dataset.status !== "READY") throw unprocessable("The dataset is not ready for analysis");
      let conversation = null;
      if (conversationId) {
        // Only the caller's own conversation in this organisation. Anything else is a 404.
        conversation = await findOwnConversation(tx, auth, conversationId);
        if (conversation.datasetId !== dataset.id) {
          throw unprocessable("This conversation is about a different dataset. Start a new conversation for this dataset.");
        }
      }
      const created = await tx.analysis.create({
        data: {
          organizationId: auth.organizationId,
          datasetId: dataset.id,
          userId: auth.userId,
          question,
          status: "PENDING",
          conversationId: conversation ? conversation.id : null,
          visibility: await visibilityFor(tx, auth, conversation),
        },
      });
      if (conversation) {
        await tx.conversation.updateMany({
          where: { id: conversation.id, organizationId: auth.organizationId, userId: auth.userId },
          data: { updatedAt: new Date(), ...(conversation.title ? {} : { title: titleFromQuestion(question) }) },
        });
      }
      await recordAudit(tx, {
        organizationId: auth.organizationId,
        userId: auth.userId,
        action: "analysis.created",
        resourceType: "Analysis",
        resourceId: created.id,
        metadata: { datasetId: dataset.id },
      });
      return created;
    },
    auth.userId
  );
  return executeAnalysis(auth, analysis.id);
}

/**
 * Runs the 16-step workflow for one analysis record:
 * load data, get AI method recommendation, validate it, run the engine,
 * get AI interpretation, validate it, then save the result.
 */
async function executeAnalysis(auth, analysisId) {
  const context = await withTenant(auth.organizationId, async (tx) => {
    const analysis = await tx.analysis.findFirst({ where: { id: analysisId, ...visibleTo(auth) } });
    if (!analysis) throw notFound("Analysis not found");
    if (analysis.status === "PROCESSING" && !isStale(analysis)) throw conflict("This analysis is already running");
    const dataset = await tx.dataset.findFirst({
      where: { id: analysis.datasetId, organizationId: auth.organizationId, deletedAt: null, status: "READY" },
      include: { columns: { orderBy: { position: "asc" } } },
    });
    if (!dataset) throw unprocessable("The dataset is no longer available for analysis");
    await tx.analysis.update({ where: { id: analysis.id }, data: { status: "PROCESSING", errorMessage: null } });
    const previousTurns = analysis.conversationId ? await loadPreviousTurns(tx, auth, analysis) : [];
    return { analysis, dataset, previousTurns };
  }, auth.userId);

  try {
    const table = await loadStoredTable(context.dataset);
    const columns = context.dataset.columns.map((c) => ({
      columnName: c.columnName,
      inferredType: c.inferredType,
      isSensitive: c.isSensitive,
      missingCount: c.missingCount,
      uniqueCount: c.uniqueCount,
    }));

    const { plan, rationale, followUp } = await recommendAnalysis({
      question: context.analysis.question,
      columns,
      table,
      previousTurns: context.previousTurns.map((t) => t.prompt),
    });
    const analysis = runAnalysis(plan, table, columns);
    analysis.methodology.aiDisclosure = { ...AI_DISCLOSURE, rationale };
    // The most recent earlier turn, when the model says it resolved the question with earlier turns.
    const basedOn = followUp && context.previousTurns.length ? context.previousTurns[context.previousTurns.length - 1] : null;
    if (context.analysis.conversationId) {
      analysis.methodology.conversationContext = {
        followUp: Boolean(basedOn),
        basedOnAnalysisId: basedOn ? basedOn.id : null,
        turnsProvided: context.previousTurns.length,
      };
    }

    const interpretation = await interpretResults({ question: context.analysis.question, analysis }).catch((err) => {
      logger.warn("analysis.interpretation_failed", { analysisId, category: (err && (err.code || err.name)) || "unknown" });
      return { text: null, reason: "AI interpretation was unavailable", attempts: 1 };
    });
    analysis.methodology.interpretationCheck = {
      passed: Boolean(interpretation.text),
      attempts: interpretation.attempts || 0,
      ...(interpretation.text ? {} : { reason: interpretation.reason }),
    };
    if (!interpretation.text) {
      analysis.limitations.push(`Interpretation not generated: ${interpretation.reason}. Review the statistics directly.`);
    }

    await withTenant(auth.organizationId, async (tx) => {
      await tx.analysisResult.upsert({
        where: { analysisId: context.analysis.id },
        create: {
          organizationId: auth.organizationId,
          analysisId: context.analysis.id,
          methodology: analysis.methodology,
          statisticalResults: analysis.results,
          interpretation: interpretation.text,
          visualizationData: analysis.visualizationData,
          assumptions: analysis.assumptions,
          limitations: analysis.limitations,
        },
        update: {
          methodology: analysis.methodology,
          statisticalResults: analysis.results,
          interpretation: interpretation.text,
          visualizationData: analysis.visualizationData,
          assumptions: analysis.assumptions,
          limitations: analysis.limitations,
        },
      });
      await tx.analysis.update({
        where: { id: context.analysis.id },
        data: {
          status: "COMPLETED",
          analysisType: analysis.analysisType,
          errorMessage: null,
          followUpOfId: basedOn ? basedOn.id : null,
        },
      });
      await recordAudit(tx, {
        organizationId: auth.organizationId,
        userId: auth.userId,
        action: "analysis.completed",
        resourceType: "Analysis",
        resourceId: context.analysis.id,
        metadata: { analysisType: analysis.analysisType, methodName: METHOD_NAMES[analysis.analysisType] },
      });
    }, auth.userId);
  } catch (err) {
    if (!(err instanceof AnalysisError) && !(err instanceof AppError)) {
      logger.error("analysis.failed", { analysisId, category: (err && (err.code || err.name)) || "unknown" });
    }
    const message = safeErrorMessage(err);
    await withTenant(auth.organizationId, async (tx) => {
      await tx.analysis.update({
        where: { id: context.analysis.id },
        data: { status: "FAILED", errorMessage: message },
      });
      await recordAudit(tx, {
        organizationId: auth.organizationId,
        userId: auth.userId,
        action: "analysis.failed",
        resourceType: "Analysis",
        resourceId: context.analysis.id,
      });
    }, auth.userId);
  }

  return getAnalysis(auth, context.analysis.id);
}

/**
 * Up to MAX_CONTEXT_TURNS completed turns before this one in the same conversation, oldest first.
 * The conversation id comes from the stored analysis, which was linked only after an ownership check.
 */
async function loadPreviousTurns(tx, auth, analysis) {
  const rows = await tx.analysis.findMany({
    where: {
      organizationId: auth.organizationId,
      conversationId: analysis.conversationId,
      status: "COMPLETED",
      createdAt: { lt: analysis.createdAt },
      id: { not: analysis.id },
    },
    orderBy: { createdAt: "desc" },
    take: MAX_CONTEXT_TURNS,
    select: { id: true, question: true, analysisType: true, result: { select: { methodology: true } } },
  });
  return rows.reverse().map((r) => ({
    id: r.id,
    prompt: {
      question: r.question,
      analysisType: r.analysisType,
      variables: (r.result && r.result.methodology && r.result.methodology.variables) || {},
    },
  }));
}

async function getAnalysis(auth, id) {
  return withTenant(auth.organizationId, async (tx) => {
    const analysis = await tx.analysis.findFirst({
      where: { id, ...visibleTo(auth) },
      include: { result: true, followUpOf: { select: { id: true, question: true } } },
    });
    if (!analysis) throw notFound("Analysis not found");
    return analysisView(analysis);
  }, auth.userId);
}

async function listAnalyses(auth, query) {
  const { page, pageSize, skip, take } = paginate(query);
  return withTenant(auth.organizationId, async (tx) => {
    const where = {
      ...visibleTo(auth),
      ...(query.datasetId ? { datasetId: query.datasetId } : {}),
    };
    const [items, total] = await Promise.all([
      tx.analysis.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip,
        take,
        include: { result: true, followUpOf: { select: { id: true, question: true } } },
      }),
      tx.analysis.count({ where }),
    ]);
    return { items: items.map(analysisView), meta: pageMeta({ page, pageSize }, total) };
  }, auth.userId);
}

async function retryAnalysis(auth, id) {
  const analysis = await withTenant(auth.organizationId, (tx) =>
    tx.analysis.findFirst({ where: { id, ...visibleTo(auth) } }), auth.userId);
  if (!analysis) throw notFound("Analysis not found");
  if (auth.role !== "ORGANIZATION_ADMIN" && analysis.userId !== auth.userId) {
    throw new AppError(403, "You can retry only your own analyses", "FORBIDDEN");
  }
  if (analysis.status !== "FAILED" && !(analysis.status === "PROCESSING" && isStale(analysis))) {
    throw conflict("Only failed analyses can be retried");
  }
  return executeAnalysis(auth, id);
}

module.exports = { createAnalysis, getAnalysis, listAnalyses, retryAnalysis, executeAnalysis, analysisView };
