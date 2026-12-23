const fs = require('fs');
const path = require('path');
const {
  validateBody,
  openhandsStartSchema,
  openhandsMessageSchema,
  openhandsCommitSchema,
} = require('../lib/schemas');

function registerOpenHandsRoutes(app, deps) {
  const { readStore, writeStore, SHARED_KB_DIR } = deps;

  app.get('/api/openhands/health', async (req, res) => {
    const store = readStore();
    const baseUrl = (store.settings.openHandsUrl || 'http://localhost:3000').replace(/\/$/, '');
    try {
      const r = await fetch(`${baseUrl}/api/options/config`, { signal: AbortSignal.timeout(2500) });
      if (r.ok) {
        const data = await r.json().catch(() => ({}));
        return res.json({ online: true, url: baseUrl, config: data });
      }
      const root = await fetch(baseUrl, { signal: AbortSignal.timeout(2500) });
      return res.json({ online: root.ok, url: baseUrl });
    } catch (err) {
      return res.json({ online: false, url: baseUrl, error: err.message });
    }
  });

  app.post('/api/openhands/conversations', validateBody(openhandsStartSchema), async (req, res) => {
    const store = readStore();
    const baseUrl = (store.settings.openHandsUrl || 'http://localhost:3000').replace(/\/$/, '');
    const { initialMessage, model, projectId } = req.body || {};

    try {
      if (store.settings.openRouterApiKey) {
        await fetch(`${baseUrl}/api/settings`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            llm_model: `openrouter/${model || store.settings.defaultModel}`,
            llm_api_key: store.settings.openRouterApiKey,
            confirmation_mode: store.settings.approvalMode === 'ask',
          }),
          signal: AbortSignal.timeout(4000),
        }).catch((err) => console.warn('OpenHands settings pre-sync skipped:', err.message));
      }

      const r = await fetch(`${baseUrl}/api/conversations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          initial_user_msg: initialMessage || '',
        }),
        signal: AbortSignal.timeout(15000),
      });

      const data = await r.json().catch(() => ({}));
      if (!r.ok) {
        return res
          .status(r.status)
          .json({ error: data.detail || data.message || 'OpenHands failed to start conversation' });
      }

      const ohId = data.conversation_id || data.id;
      let localConversationId = null;
      if (ohId) {
        const fresh = readStore();
        const project = fresh.projects.find((p) => p.id === projectId) || fresh.projects[0];
        const now = Date.now();
        const conv = {
          id: `conv_${now}`,
          projectId: project?.id || 'default-workspace',
          title: (initialMessage || 'New conversation').slice(0, 48),
          model: model || fresh.settings.defaultModel,
          engine: 'openhands',
          openHandsId: String(ohId),
          messages: [{ id: `msg_${now}`, role: 'user', content: initialMessage || '', timestamp: now }],
          costUsd: 0,
          updatedAt: now,
        };
        fresh.conversations.unshift(conv);
        writeStore(fresh);
        localConversationId = conv.id;
      }
      res.json({ ...data, localConversationId });
    } catch (err) {
      res.status(503).json({ error: `Could not connect to OpenHands (${baseUrl}): ${err.message}` });
    }
  });

  app.get('/api/openhands/conversations/:ohId/events', async (req, res) => {
    const store = readStore();
    const baseUrl = (store.settings.openHandsUrl || 'http://localhost:3000').replace(/\/$/, '');
    const { ohId } = req.params;

    try {
      let r = await fetch(`${baseUrl}/api/conversations/${ohId}/events`, { signal: AbortSignal.timeout(5000) });
      if (!r.ok) {
        r = await fetch(`${baseUrl}/api/v1/conversation/${ohId}/events/search`, {
          signal: AbortSignal.timeout(5000),
        });
      }
      const data = await r.json().catch(() => ({ events: [] }));
      res.json(data);
    } catch (err) {
      res.status(503).json({ error: err.message, events: [] });
    }
  });

  app.post(
    '/api/openhands/conversations/:ohId/message',
    validateBody(openhandsMessageSchema),
    async (req, res) => {
      const store = readStore();
      const baseUrl = (store.settings.openHandsUrl || 'http://localhost:3000').replace(/\/$/, '');
      const { ohId } = req.params;
      const { message } = req.body || {};

      try {
        const r = await fetch(`${baseUrl}/api/conversations/${ohId}/message`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ message }),
          signal: AbortSignal.timeout(10000),
        });
        const data = await r.json().catch(() => ({}));
        if (r.ok && typeof message === 'string') {
          const fresh = readStore();
          const conv = fresh.conversations.find((c) => c.openHandsId === ohId);
          if (conv) {
            const now = Date.now();
            conv.messages.push({ id: `msg_${now}`, role: 'user', content: message, timestamp: now });
            conv.updatedAt = now;
            writeStore(fresh);
          }
        }
        res.status(r.status).json(data);
      } catch (err) {
        res.status(503).json({ error: err.message });
      }
    }
  );

  app.post(
    '/api/openhands/conversations/:ohId/commit',
    validateBody(openhandsCommitSchema),
    (req, res) => {
      const { ohId } = req.params;
      const { content, tools, model } = req.body || {};
      const store = readStore();
      const conv = store.conversations.find((c) => c.openHandsId === ohId);
      if (!conv) {
        return res.status(404).json({ error: 'No local conversation found for this OpenHands session.' });
      }
      const now = Date.now();
      conv.messages.push({
        id: `msg_${now}_a`,
        role: 'assistant',
        content: typeof content === 'string' ? content.slice(0, 200000) : '',
        tools: Array.isArray(tools) ? tools.slice(0, 200) : [],
        model: typeof model === 'string' ? model : `openhands/${conv.model}`,
        timestamp: now,
      });
      conv.updatedAt = now;
      writeStore(store);

      try {
        const md = [
          `# ${conv.title}`,
          `- **ID:** ${conv.id}`,
          `- **Model:** ${conv.model}`,
          `- **Updated:** ${new Date(conv.updatedAt).toISOString()}`,
          '',
          ...conv.messages.map((m) => `### ${m.role === 'user' ? 'User' : 'Assistant'}\n\n${m.content}\n`),
        ].join('\n');
        fs.writeFileSync(path.join(SHARED_KB_DIR, `${conv.id}.md`), md, 'utf8');
      } catch (err) {
        console.warn('Could not write OpenHands shared-knowledge markdown:', err.message);
      }

      res.json({ ok: true });
    }
  );
}

module.exports = { registerOpenHandsRoutes };
