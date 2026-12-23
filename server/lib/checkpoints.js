const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const SHA_RE = /^[0-9a-f]{7,40}$/i;

function runGit(args, cwd, timeoutMs = 15_000) {
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      args,
      { cwd, timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024, windowsHide: true },
      (err, stdout, stderr) => {
        if (err) {
          const detail = (stderr || stdout || err.message || '').trim();
          const wrapped = new Error(detail || `git ${args[0]} failed`);
          wrapped.code = err.code;
          return reject(wrapped);
        }
        resolve((stdout || '').trim());
      }
    );
  });
}

async function ensureGitRepo(workspaceRoot) {
  if (!workspaceRoot || !fs.existsSync(workspaceRoot)) {
    return { ok: false, error: 'Workspace directory does not exist.' };
  }
  const gitDir = path.join(workspaceRoot, '.git');
  if (!fs.existsSync(gitDir)) {
    await runGit(['init'], workspaceRoot);
  }
  // Ensure local git identity exists so commits work even on fresh machines
  try {
    await runGit(['config', '--local', 'user.name'], workspaceRoot);
  } catch {
    await runGit(['config', '--local', 'user.name', 'Open Gravity'], workspaceRoot);
  }
  try {
    await runGit(['config', '--local', 'user.email'], workspaceRoot);
  } catch {
    await runGit(['config', '--local', 'user.email', 'checkpoints@opengravity.local'], workspaceRoot);
  }

  const gitignorePath = path.join(workspaceRoot, '.gitignore');
  if (!fs.existsSync(gitignorePath)) {
    fs.writeFileSync(gitignorePath, 'node_modules/\n.DS_Store\nThumbs.db\n', 'utf8');
  }
  return { ok: true };
}

function sanitizeLabel(label) {
  return String(label || 'turn')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 72) || 'turn';
}

async function createCheckpoint(workspaceRoot, label = 'turn') {
  try {
    const init = await ensureGitRepo(workspaceRoot);
    if (!init.ok) return init;

    await runGit(['add', '-A'], workspaceRoot);
    const status = await runGit(['status', '--porcelain'], workspaceRoot);
    if (!status) {
      return { ok: true, created: false, skipped: true };
    }
    const msg = `checkpoint: ${sanitizeLabel(label)}`;
    await runGit(['commit', '-m', msg, '--no-verify'], workspaceRoot);
    const sha = await runGit(['rev-parse', 'HEAD'], workspaceRoot);
    return {
      ok: true,
      created: true,
      sha,
      shortSha: sha.slice(0, 7),
      message: msg,
    };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

async function listCheckpoints(workspaceRoot, limit = 15) {
  try {
    if (!workspaceRoot || !fs.existsSync(path.join(workspaceRoot, '.git'))) {
      return { ok: true, checkpoints: [] };
    }
    const n = Math.max(1, Math.min(Number(limit) || 15, 50));
    const out = await runGit(['log', `-n`, String(n), '--format=%H%x1f%h%x1f%aI%x1f%s'], workspaceRoot);
    if (!out) return { ok: true, checkpoints: [] };
    const checkpoints = out
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => {
        const [sha, shortSha, date, message] = line.split('\x1f');
        return { sha, shortSha, date, message };
      });
    return { ok: true, checkpoints };
  } catch (err) {
    // Empty git repo with no commits yet
    if (/does not have any commits/i.test(err.message)) {
      return { ok: true, checkpoints: [] };
    }
    return { ok: false, checkpoints: [], error: err.message };
  }
}

async function restoreCheckpoint(workspaceRoot, sha) {
  if (!SHA_RE.test(String(sha || ''))) {
    return { ok: false, error: 'Invalid checkpoint SHA.' };
  }
  try {
    if (!workspaceRoot || !fs.existsSync(path.join(workspaceRoot, '.git'))) {
      return { ok: false, error: 'No checkpoint history exists for this workspace yet.' };
    }
    // Verify commit exists before mutating anything
    const resolved = await runGit(['rev-parse', '--verify', `${sha}^{commit}`], workspaceRoot);
    await runGit(['reset', '--hard', resolved], workspaceRoot);
    await runGit(['clean', '-fd'], workspaceRoot);
    return {
      ok: true,
      restoredSha: resolved,
      shortSha: resolved.slice(0, 7),
    };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

module.exports = {
  ensureGitRepo,
  createCheckpoint,
  listCheckpoints,
  restoreCheckpoint,
};
