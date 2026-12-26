// Direct GitHub & Git operations for Open Gravity using the authenticated local
// `gh` and `git` CLIs. Works across any project folder (workspace subfolder, ".",
// or absolute path) with zero loopback HTTP dependencies.
const fs = require('fs');
const path = require('path');

function safeArg(v) {
  return String(v || '').replace(/[\r\n`$;&|<>"]/g, '').trim();
}

async function getGitHubStatus(runCli, cwd) {
  const r = await runCli('gh auth status 2>&1', cwd, 15_000);
  const m = r.output.match(/Logged in to github\.com account ([A-Za-z0-9_-]+)/i);
  const account = m ? m[1] : null;
  return {
    connected: Boolean(account) || r.ok,
    account,
    raw: r.output.slice(0, 600),
  };
}

async function listRepos(runCli, cwd, limit = 25) {
  const n = Math.min(Math.max(Number(limit) || 25, 1), 100);
  const r = await runCli(
    `gh repo list --limit ${n} --json nameWithOwner,url,isPrivate,updatedAt,description`,
    cwd,
    25_000
  );
  if (!r.ok) {
    throw new Error(`Could not list GitHub repos (run \`gh auth login\` first): ${r.output.slice(0, 500)}`);
  }
  const repos = JSON.parse(r.stdout || '[]');
  return repos;
}

async function cloneRepo(runCli, { repo, destParent, folderName }) {
  const cleanRepo = safeArg(repo);
  if (!cleanRepo) throw new Error('Repository name (e.g. owner/repo or https://github.com/owner/repo) is required.');
  const derivedName =
    safeArg(folderName) ||
    cleanRepo
      .replace(/\.git$/i, '')
      .split('/')
      .pop()
      .replace(/[^a-z0-9._-]+/gi, '-');
  const destDir = path.join(destParent, derivedName);
  if (fs.existsSync(destDir)) {
    return { ok: true, alreadyExists: true, path: destDir, name: derivedName, log: 'Folder already exists locally.' };
  }
  fs.mkdirSync(destParent, { recursive: true });
  let r = await runCli(`gh repo clone ${cleanRepo} "${destDir}"`, destParent, 120_000);
  if (!r.ok) {
    // Fallback to plain `git clone` (works for public repos even without `gh` CLI auth, e.g. Cloud Run)
    const gitUrl = /^https?:\/\//i.test(cleanRepo)
      ? cleanRepo
      : `https://github.com/${cleanRepo.replace(/^\/+/, '')}.git`;
    const fallback = await runCli(`git clone "${gitUrl}" "${destDir}"`, destParent, 120_000);
    if (fallback.ok) {
      r = fallback;
    } else {
      throw new Error(`Clone failed: ${fallback.output.slice(-1200) || r.output.slice(-1200)}`);
    }
  }
  return { ok: true, alreadyExists: false, path: destDir, name: derivedName, log: r.output.slice(-800) };
}

function parseCommitLine(stdout) {
  const line = String(stdout || '').trim().split(/\r?\n/)[0] || '';
  if (!line || !line.includes('|')) return null;
  const [hash, date, ...rest] = line.split('|');
  return { hash: hash.trim(), date: date.trim(), subject: rest.join('|').trim() };
}

async function getRepoStatusAndPull(runCli, targetDir, { pull = false, fetchRemote = true } = {}) {
  if (!fs.existsSync(path.join(targetDir, '.git'))) {
    return { isGitRepo: false, summary: 'Not a git repository yet. Use github_push to initialize and push.' };
  }
  const [branchRes, remoteRes] = await Promise.all([
    runCli('git rev-parse --abbrev-ref HEAD', targetDir, 10_000),
    runCli('git remote get-url origin', targetDir, 10_000),
  ]);
  const branch = (branchRes.stdout || 'main').trim() || 'main';
  const remoteUrl = remoteRes.ok ? remoteRes.stdout.trim().replace(/\.git$/, '') : '(no remote)';

  let fetchNote = '';
  if (fetchRemote && remoteRes.ok) {
    const f = await runCli(`git fetch origin ${safeArg(branch)}`, targetDir, 30_000);
    if (!f.ok) fetchNote = `Fetch warning: ${f.output.slice(-240)}`;
  }

  let pullOutput = '';
  if (pull && remoteRes.ok) {
    const p = await runCli(`git pull --rebase origin ${safeArg(branch)}`, targetDir, 60_000);
    pullOutput = p.ok ? `Pulled latest from origin/${branch}: ${p.output.slice(-400)}` : `Pull failed: ${p.output.slice(-600)}`;
  }

  const [statusRes, localLogRes, remoteLogRes, aheadBehindRes] = await Promise.all([
    runCli('git status -sb', targetDir, 10_000),
    runCli('git log -1 --format="%h|%cI|%s"', targetDir, 10_000),
    remoteRes.ok
      ? runCli(`git log -1 origin/${safeArg(branch)} --format="%h|%cI|%s"`, targetDir, 10_000)
      : Promise.resolve({ ok: false, stdout: '' }),
    remoteRes.ok
      ? runCli(`git rev-list --left-right --count HEAD...origin/${safeArg(branch)}`, targetDir, 10_000)
      : Promise.resolve({ ok: false, stdout: '' }),
  ]);

  const statusLines = String(statusRes.output || '')
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter(Boolean);
  const dirtyFiles = statusLines.filter((l) => !l.startsWith('##')).map((l) => l.trim());

  let ahead = 0;
  let behind = 0;
  if (aheadBehindRes.ok && aheadBehindRes.stdout) {
    const parts = aheadBehindRes.stdout.trim().split(/\s+/);
    ahead = Number(parts[0]) || 0;
    behind = Number(parts[1]) || 0;
  }

  const localCommit = localLogRes.ok ? parseCommitLine(localLogRes.stdout) : null;
  const remoteCommit = remoteLogRes.ok ? parseCommitLine(remoteLogRes.stdout) : null;

  return {
    isGitRepo: true,
    branch,
    remoteUrl,
    status: statusRes.output,
    localCommit,
    remoteCommit,
    ahead,
    behind,
    dirtyFiles,
    isDirty: dirtyFiles.length > 0,
    fetchNote,
    pullOutput,
  };
}

async function getWorkflowStatus(runCli, targetDir) {
  const wfDir = path.join(targetDir, '.github', 'workflows');
  const workflowFiles = [];
  let hasFirebaseAutoDeploy = false;

  if (fs.existsSync(wfDir)) {
    for (const entry of fs.readdirSync(wfDir, { withFileTypes: true })) {
      if (!entry.isFile() || !/\.ya?ml$/i.test(entry.name)) continue;
      const full = path.join(wfDir, entry.name);
      workflowFiles.push(`.github/workflows/${entry.name}`);
      try {
        const text = fs.readFileSync(full, 'utf8');
        if (/action-hosting-deploy|firebase\s+deploy/i.test(text)) {
          hasFirebaseAutoDeploy = true;
        }
      } catch {
        /* ignore unreadable workflow */
      }
    }
  }

  const [secretsRes, runsRes] = await Promise.all([
    runCli('gh secret list', targetDir, 15_000),
    runCli('gh run list --limit 5 --json databaseId,workflowName,status,conclusion,createdAt,url,headSha', targetDir, 20_000),
  ]);

  const allSecrets = secretsRes.ok
    ? String(secretsRes.stdout || '')
        .split(/\r?\n/)
        .map((l) => l.trim().split(/\s+/)[0])
        .filter(Boolean)
    : [];
  const firebaseSecrets = allSecrets.filter((s) => /FIREBASE/i.test(s));

  let recentRuns = [];
  if (runsRes.ok && runsRes.stdout) {
    try {
      const parsed = JSON.parse(runsRes.stdout);
      if (Array.isArray(parsed)) recentRuns = parsed;
    } catch {
      recentRuns = [];
    }
  }

  return {
    workflowFiles,
    hasFirebaseAutoDeploy,
    firebaseSecrets,
    allSecrets,
    recentRuns,
  };
}

async function pushFolderToGitHub(runCli, targetDir, { repoName, visibility = 'private', commitMessage } = {}) {
  if (!fs.existsSync(targetDir)) {
    throw new Error(`Folder not found: ${targetDir}`);
  }
  const cleanRepoName = String(repoName || path.basename(targetDir))
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!cleanRepoName) throw new Error('A valid repository name is required.');

  const giPath = path.join(targetDir, '.gitignore');
  if (!fs.existsSync(giPath)) {
    fs.writeFileSync(giPath, 'node_modules/\n.env\n.env.local\n.env*.local\ndist/\nout/\n.next/\n*.log\n', 'utf8');
  }

  if (!fs.existsSync(path.join(targetDir, '.git'))) {
    await runCli('git init -b main', targetDir, 15_000);
  }
  const branchRes = await runCli('git rev-parse --abbrev-ref HEAD', targetDir, 10_000);
  const branch = (branchRes.stdout && branchRes.stdout !== 'HEAD' ? branchRes.stdout : 'main').trim();

  await runCli('git add -A', targetDir, 25_000);
  const msg = safeArg(commitMessage) || `Update ${cleanRepoName} from Open Gravity`;
  await runCli(`git commit -m "${msg}"`, targetDir, 25_000);

  const remoteCheck = await runCli('git remote get-url origin', targetDir, 10_000);
  let result;
  let repoUrl = '';
  if (remoteCheck.ok && remoteCheck.stdout) {
    repoUrl = remoteCheck.stdout.replace(/\.git$/, '');
    result = await runCli(`git push -u origin ${safeArg(branch)}`, targetDir, 90_000);
    if (!result.ok && /rejected|fetch first|non-fast-forward/i.test(result.output)) {
      const rebase = await runCli(`git pull --rebase origin ${safeArg(branch)}`, targetDir, 60_000);
      if (rebase.ok) {
        result = await runCli(`git push -u origin ${safeArg(branch)}`, targetDir, 90_000);
      }
    }
  } else {
    const visFlag = visibility === 'public' ? '--public' : '--private';
    result = await runCli(
      `gh repo create ${cleanRepoName} ${visFlag} --source=. --remote=origin --push`,
      targetDir,
      90_000
    );
    const urlMatch = result.output.match(/https:\/\/github\.com\/[^\s]+/i);
    repoUrl = urlMatch ? urlMatch[0].replace(/\.git$/, '') : '';
  }

  if (!result.ok && !/Everything up-to-date/i.test(result.output)) {
    throw new Error(result.output || 'GitHub push failed.');
  }

  const headRes = await runCli('git rev-parse --short HEAD', targetDir, 10_000);
  return {
    ok: true,
    repoName: cleanRepoName,
    repoUrl: repoUrl || `https://github.com/${cleanRepoName}`,
    branch,
    commit: headRes.stdout || '',
    visibility: visibility === 'public' ? 'public' : 'private',
    log: result.output.slice(-1500),
  };
}

async function issuesAndPrs(runCli, targetDir, { action, title, body, base, limit = 15 } = {}) {
  const n = Math.min(Math.max(Number(limit) || 15, 1), 50);
  if (action === 'list_issues') {
    const r = await runCli(`gh issue list --limit ${n} --json number,title,state,url`, targetDir, 25_000);
    if (!r.ok) throw new Error(r.output);
    return r.stdout || '[]';
  }
  if (action === 'list_prs') {
    const r = await runCli(`gh pr list --limit ${n} --json number,title,state,headRefName,url`, targetDir, 25_000);
    if (!r.ok) throw new Error(r.output);
    return r.stdout || '[]';
  }
  if (action === 'create_issue') {
    if (!title) throw new Error('Issue title is required.');
    const r = await runCli(
      `gh issue create --title "${safeArg(title)}" --body "${safeArg(body || '')}"`,
      targetDir,
      30_000
    );
    if (!r.ok) throw new Error(r.output);
    return r.output;
  }
  if (action === 'create_pr') {
    if (!title) throw new Error('Pull request title is required.');
    const baseFlag = base ? ` --base ${safeArg(base)}` : '';
    const r = await runCli(
      `gh pr create --title "${safeArg(title)}" --body "${safeArg(body || '')}"${baseFlag}`,
      targetDir,
      30_000
    );
    if (!r.ok) throw new Error(r.output);
    return r.output;
  }
  throw new Error('Unsupported action. Use list_issues, list_prs, create_issue, or create_pr.');
}

module.exports = {
  getGitHubStatus,
  listRepos,
  cloneRepo,
  getRepoStatusAndPull,
  getWorkflowStatus,
  pushFolderToGitHub,
  issuesAndPrs,
};
