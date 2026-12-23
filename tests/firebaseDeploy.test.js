const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { detectBuildPlan, deployBackend, createProject } = require('../server/lib/firebaseDeploy');

function fixture(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'og-fb-'));
  for (const [rel, content] of Object.entries(files)) {
    const p = path.join(dir, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, content);
  }
  return dir;
}

test('detectBuildPlan finds a client-only Next.js app inside a pnpm monorepo as next-static', () => {
  const dir = fixture({
    'pnpm-workspace.yaml': 'packages:\n  - apps/*\n',
    'package.json': JSON.stringify({ name: 'root', private: true, scripts: { build: 'turbo build' } }),
    'apps/web/package.json': JSON.stringify({ name: '@x/web', dependencies: { next: '15.3.0' } }),
    'apps/web/next.config.ts': "const nextConfig = {};\nexport default nextConfig;\n",
    'apps/web/src/app/page.tsx': "'use client';\nexport default function P(){return null}\n",
  });
  const plan = detectBuildPlan(dir);
  assert.strictEqual(plan.framework, 'next-static');
  assert.strictEqual(plan.publicDir, 'apps/web/out');
  assert.strictEqual(plan.pm, 'pnpm');
  assert.strictEqual(plan.needsExportPatch, true);
});

test('detectBuildPlan flags Next.js route handlers as next-ssr and detects Vite/static', () => {
  const ssr = fixture({
    'package.json': JSON.stringify({ name: 'a', dependencies: { next: '15' } }),
    'app/api/hello/route.ts': 'export function GET(){}',
  });
  assert.strictEqual(detectBuildPlan(ssr).framework, 'next-ssr');

  const vite = fixture({ 'package.json': JSON.stringify({ name: 'v', devDependencies: { vite: '6' } }) });
  assert.strictEqual(detectBuildPlan(vite).publicDir, 'dist');

  const html = fixture({ 'index.html': '<h1>hi</h1>' });
  assert.deepStrictEqual(
    [detectBuildPlan(html).framework, detectBuildPlan(html).publicDir],
    ['static', '.']
  );
});

test('createProject surfaces the real reason from firebase-debug.log with actionable advice', async () => {
  const dir = fixture({
    'firebase-debug.log':
      '[debug] x\n[debug] FirebaseError: The project cannot be created because you have exceeded your allotted project quota.\n[error] Error: Failed to create project. See firebase-debug.log for more info.\n',
  });
  const runCli = async () => ({ ok: false, stdout: '', output: 'Error: Failed to create project. See firebase-debug.log' });
  await assert.rejects(createProject({ runCli, cwd: dir, projectId: 'chatwave-prod' }), (e) =>
    /project quota/i.test(e.message) && /What to do/.test(e.message)
  );
});

test('deployBackend refuses shared Firebase projects without explicit consent', async () => {
  const dir = fixture({ 'firebase.json': JSON.stringify({ firestore: { rules: 'firestore.rules' } }) });
  const calls = [];
  const runCli = async (cmd) => {
    calls.push(cmd);
    return {
      ok: true,
      stdout: JSON.stringify({ result: [{ name: 'projects/p/sites/other-app' }, { name: 'projects/p/sites/my-proj' }] }),
      output: '',
    };
  };
  await assert.rejects(
    deployBackend({ runCli, targetDir: dir, firebaseProjectId: 'my-proj' }),
    (e) => e.code === 'SHARED_PROJECT'
  );
  assert.ok(!calls.some((c) => c.startsWith('firebase deploy')), 'must not deploy rules');
});
