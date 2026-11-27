const service = require("../services/conversation.service");
const { analysisView } = require("../services/analysis.service");

const wrap = (fn, status = 200) => async (req, res, next) => {
  try {
    const data = await fn(req);
    res.status(status).json({ success: true, data });
  } catch (err) {
    next(err);
  }
};

module.exports = {
  create: wrap((req) => service.createConversation(req.auth, req.body), 201),
  list: wrap((req) => service.listConversations(req.auth, req.query)),
  get: wrap((req) => service.getConversation(req.auth, req.params.id, analysisView)),
  rename: wrap((req) => service.renameConversation(req.auth, req.params.id, req.body)),
  remove: wrap((req) => service.deleteConversation(req.auth, req.params.id)),
};
