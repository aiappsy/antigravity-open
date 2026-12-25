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

const customizationsSchema = z
  .object({
    globalRules: z.string().max(100_000).optional(),
  })
  .passthrough();

const projectCreateSchema = z.object({
  name: z.string().trim().min(1, 'Project name is required').max(120),
  path: z.string().trim().min(1, 'Local folder path is required').max(1024),
  createIfMissing: z.boolean().optional(),
});

const uiStateSchema = z.object({
  activeProjectId: z.string().max(128).optional().nullable(),
  activeConversationId: z.string().max(128).optional().nullable(),
});

const modelIdSchema = z.object({
  modelId: z.string().trim().min(1, 'modelId is required').max(200),
});

const modelRecommendSchema = z
  .object({
    preset: z.string().max(64).optional(),
    task: z.string().max(4000).optional(),
  })
  .passthrough();

const testKeySchema = z
  .object({
    openRouterApiKey: z.string().max(512).optional(),
    apiKey: z.string().max(512).optional(),
  })
  .passthrough();

const approvalSchema = z.object({
  approved: z.boolean(),
});

const checkpointRestoreSchema = z.object({
  projectId: z.string().max(128).optional().nullable(),
  sha: z.string().regex(SHA_RE, 'Invalid checkpoint SHA'),
});

const workspaceOpenSchema = z.object({
  projectId: z.string().max(128).optional().nullable(),
  subpath: z.string().max(1024).optional().nullable(),
});

const workspaceUploadSchema = z.object({
  projectId: z.string().max(128).optional().nullable(),
  filename: z.string().trim().min(1, 'filename is required').max(255),
  contentBase64: z.string().min(1, 'contentBase64 is required'),
});

const deployGithubSchema = z
  .object({
    folder: z.string().trim().min(1).max(256).optional(),
    repoName: z.string().trim().min(1).max(128).optional(),
    isPrivate: z.boolean().optional(),
    visibility: z.enum(['public', 'private']).optional(),
    projectId: z.string().max(128).optional().nullable(),
  })
  .passthrough();

const deployFirebaseSchema = z
  .object({
    folder: z.string().trim().min(1).max(256).optional(),
    projectId: z.string().max(128).optional().nullable(),
    firebaseProjectId: z.string().max(128).optional(),
    hostingSiteId: z.string().max(128).optional(),
    siteId: z.string().max(128).optional(),
    publicDir: z.string().max(256).optional(),
    allowOverwrite: z.boolean().optional(),
    allowOverwriteExisting: z.boolean().optional(),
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
    connectNow: z.boolean().optional(),
  })
  .passthrough();

const strategySchema = z.object({
  idea: z.string().max(8000).optional(),
});

const tregSettingsSchema = z.object({
  tregBaseUrl: z.string().max(512).optional(),
  tregToken: z.string().max(1024).optional(),
  tregEnabled: z.boolean().optional(),
  tregSkillEnabled: z.boolean().optional(),
});

const tregTestSchema = z.object({
  tregBaseUrl: z.string().max(512).optional(),
  tregToken: z.string().max(1024).optional(),
});

const reaSettingsSchema = z.object({
  reaEnabled: z.boolean().optional(),
  reaSkillEnabled: z.boolean().optional(),
  reaPath: z.string().max(1024).optional(),
  reaCategory: z.enum(['web', 'js', 'android', 'native', 'all']).optional(),
});

const reaBrowserLaunchSchema = z.object({
  url: z.string().max(2048).optional(),
});

const reaConnectSchema = z.object({
  reaPath: z.string().max(1024).optional(),
});

const antigravityAttachSchema = z.object({
  name: z.string().trim().min(1, 'name is required').max(120),
  path: z.string().trim().min(1, 'path is required').max(1024),
});

const openhandsStartSchema = z
  .object({
    message: z.string().max(200_000).optional(),
    projectId: z.string().max(128).optional().nullable(),
    model: z.string().max(200).optional().nullable(),
  })
  .passthrough();

const openhandsMessageSchema = z.object({
  message: z.string().trim().min(1, 'Message is required').max(200_000),
});

const openhandsCommitSchema = z
  .object({
    conversationId: z.string().max(128).optional(),
    content: z.string().max(200_000).optional(),
    costUsd: z.coerce.number().min(0).optional(),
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
  customizationsSchema,
  projectCreateSchema,
  uiStateSchema,
  modelIdSchema,
  modelRecommendSchema,
  testKeySchema,
  approvalSchema,
  checkpointRestoreSchema,
  workspaceOpenSchema,
  workspaceUploadSchema,
  deployGithubSchema,
  deployFirebaseSchema,
  deployVercelSchema,
  mcpServerSchema,
  strategySchema,
  tregSettingsSchema,
  tregTestSchema,
  reaSettingsSchema,
  reaBrowserLaunchSchema,
  reaConnectSchema,
  antigravityAttachSchema,
  openhandsStartSchema,
  openhandsMessageSchema,
  openhandsCommitSchema,
};
