const { z } = require('zod');

const SHA_RE = /^[0-9a-f]{7,40}$/i;

const chatSchema = z.object({
  message: z.string().trim().min(1, 'Message is required').max(200_000, 'Message is too long'),
  conversationId: z.string().max(128).optional().nullable(),
  projectId: z.string().max(128).optional().nullable(),
  model: z.string().max(200).optional().nullable(),
  autoModel: z.boolean().optional(),
});

const settingsSchema = z
  .object({
    openRouterApiKey: z.string().max(512).optional(),
    openHandsUrl: z.string().max(512).optional(),
    engine: z.enum(['openrouter', 'openhands']).optional(),
    defaultModel: z.string().max(200).optional(),
    autoModel: z.boolean().optional(),
    approvalMode: z.enum(['ask', 'turbo']).optional(),
    currency: z.enum(['USD', 'EUR', 'NOK']).optional(),
    nokRate: z.coerce.number().min(0.1).max(1000).optional(),
    maxTurnCostUsd: z.coerce.number().min(0.01).max(50).optional(),
    workspacePath: z.string().max(1024).optional(),
  })
  .passthrough();

const approvalSchema = z.object({
  approved: z.boolean(),
});

const checkpointRestoreSchema = z.object({
  projectId: z.string().max(128).optional().nullable(),
  sha: z.string().regex(SHA_RE, 'Invalid checkpoint SHA'),
});

const deployGithubSchema = z
  .object({
    folder: z.string().trim().min(1).max(256).optional(),
    repoName: z.string().trim().min(1).max(128).optional(),
    isPrivate: z.boolean().optional(),
    projectId: z.string().max(128).optional().nullable(),
  })
  .passthrough();

const deployFirebaseSchema = z
  .object({
    folder: z.string().trim().min(1).max(256).optional(),
    projectId: z.string().max(128).optional().nullable(),
    firebaseProjectId: z.string().max(128).optional(),
    siteId: z.string().max(128).optional(),
    allowOverwrite: z.boolean().optional(),
  })
  .passthrough();

const deployVercelSchema = z
  .object({
    folder: z.string().trim().min(1).max(256).optional(),
    projectId: z.string().max(128).optional().nullable(),
  })
  .passthrough();

const mcpServerSchema = z
  .object({
    id: z.string().trim().min(1).max(64).optional(),
    name: z.string().trim().min(1).max(120).optional(),
    command: z.string().trim().min(1).max(256).optional(),
    args: z.array(z.string().max(512)).max(64).optional(),
    env: z.record(z.string(), z.string()).optional(),
    presetId: z.string().max(64).optional(),
  })
  .passthrough();

function validateBody(schema) {
  return (req, res, next) => {
    const parsed = schema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Invalid request body',
        details: parsed.error.issues.map((i) => ({
          path: i.path.join('.'),
          message: i.message,
        })),
      });
    }
    req.body = parsed.data;
    return next();
  };
}

module.exports = {
  validateBody,
  chatSchema,
  settingsSchema,
  approvalSchema,
  checkpointRestoreSchema,
  deployGithubSchema,
  deployFirebaseSchema,
  deployVercelSchema,
  mcpServerSchema,
};
