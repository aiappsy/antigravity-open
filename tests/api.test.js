const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const { app, requestApproval } = require('../server/index.js');

let server;
let baseUrl;
let sessionToken;

test.before(async () => {
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  baseUrl = `http://127.0.0.1:${port}`;

  const res = await fetch(`${baseUrl}/api/session`);
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.ok(typeof data.token === 'string' && data.token.length === 64);
  sessionToken = data.token;
});

test.after(async () => {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('Origin middleware blocks opaque sandbox Origin: null and external origins with 403', async () => {
  const nullRes = await fetch(`${baseUrl}/api/state`, {
    headers: { Origin: 'null' },
  });
  assert.equal(nullRes.status, 403);

  const evilRes = await fetch(`${baseUrl}/api/state`, {
    headers: { Origin: 'https://evil.example' },
  });
  assert.equal(evilRes.status, 403);
});

test('R18: mutating /api/* routes reject missing or invalid X-Local-Auth with 401', async () => {
  const missing = await fetch(`${baseUrl}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: 'hi' }),
  });
  assert.equal(missing.status, 401);

  const wrong = await fetch(`${baseUrl}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Local-Auth': 'deadbeef' },
    body: JSON.stringify({ message: 'hi' }),
  });
  assert.equal(wrong.status, 401);
});

test('R17: Zod validation rejects malformed POST payloads with 400 and field details', async () => {
  const authHeaders = {
    'Content-Type': 'application/json',
    'X-Local-Auth': sessionToken,
  };

  const emptyChat = await fetch(`${baseUrl}/api/chat`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ message: '   ' }),
  });
  assert.equal(emptyChat.status, 400);
  const chatErr = await emptyChat.json();
  assert.equal(chatErr.error, 'Invalid request body');
  assert.ok(Array.isArray(chatErr.details) && chatErr.details.length > 0);

  const badBudget = await fetch(`${baseUrl}/api/settings`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ maxTurnCostUsd: -5 }),
  });
  assert.equal(badBudget.status, 400);

  const badSha = await fetch(`${baseUrl}/api/workspace/checkpoints/restore`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ sha: 'not-a-sha;rm -rf /' }),
  });
  assert.equal(badSha.status, 400);

  const badApprovalType = await fetch(`${baseUrl}/api/approvals/appr_missing`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ approved: 'yes' }),
  });
  assert.equal(badApprovalType.status, 400);

  const unknownApproval = await fetch(`${baseUrl}/api/approvals/appr_missing`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ approved: true }),
  });
  assert.equal(unknownApproval.status, 404);
});

test('R12: approval gate fails closed on timeout and resolves via POST /api/approvals/:id', async () => {
  // 1. Fail-closed on timeout
  const timedOut = await requestApproval(() => {}, 'run_command', { command: 'echo hi' }, null, 40);
  assert.equal(timedOut, false);

  // 2. Explicit approval over HTTP
  let capturedId = null;
  const pending = requestApproval(
    (_type, payload) => {
      capturedId = payload.id;
    },
    'run_command',
    { command: 'npm test' },
    null,
    5000
  );
  assert.ok(capturedId, 'approval_request event should emit an id');

  const res = await fetch(`${baseUrl}/api/approvals/${capturedId}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Local-Auth': sessionToken,
    },
    body: JSON.stringify({ approved: true }),
  });
  assert.equal(res.status, 200);
  assert.equal(await pending, true);
});

test('POST /api/test-key accepts openRouterApiKey field without Zod stripping it', async () => {
  const res = await fetch(`${baseUrl}/api/test-key`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Local-Auth': sessionToken,
    },
    body: JSON.stringify({ openRouterApiKey: 'sk-or-invalid-smoke-test' }),
  });
  const data = await res.json();
  // Must NOT return "No OpenRouter API key provided." — it reached OpenRouter and failed auth
  assert.notEqual(data.error, 'No OpenRouter API key provided.');
});

test('Projects & UI state endpoints validate folders, persist selection, and clean up', async () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const tmpDir = path.join(os.tmpdir(), `og-proj-test-${Date.now()}`);
  const headers = { 'Content-Type': 'application/json', 'X-Local-Auth': sessionToken };

  // Missing folder without createIfMissing returns 400
  const missing = await fetch(`${baseUrl}/api/projects`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ name: 'tmp-test-proj', path: tmpDir }),
  });
  assert.equal(missing.status, 400);

  // With createIfMissing: true it creates & persists activeProjectId
  const createdRes = await fetch(`${baseUrl}/api/projects`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ name: 'tmp-test-proj', path: tmpDir, createIfMissing: true }),
  });
  assert.equal(createdRes.status, 200);
  const created = await createdRes.json();
  assert.ok(created.id);

  // Persist UI state
  const uiRes = await fetch(`${baseUrl}/api/ui-state`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ activeProjectId: created.id, activeConversationId: null }),
  });
  assert.equal(uiRes.status, 200);
  const uiData = await uiRes.json();
  assert.equal(uiData.ui.activeProjectId, created.id);

  // Clean up test project & temp folder
  const delRes = await fetch(`${baseUrl}/api/projects/${created.id}`, {
    method: 'DELETE',
    headers,
  });
  assert.equal(delRes.status, 200);
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
