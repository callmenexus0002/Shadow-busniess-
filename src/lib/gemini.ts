import { GoogleGenAI } from '@google/genai';
import type { AppId, LisaActionCommand, LisaModelMode } from '../types/os.ts';
import {
  INLINE_DOC_THRESHOLD_BYTES,
  type DocAnalysisMode,
  type DocAnalysisResponse,
  type StructuredDocExtraction,
} from './docAnalysis.ts';

let sharedAi: GoogleGenAI | null = null;
let sharedAiKey = '';

function readGeminiApiKey(): string {
  const raw = process.env['GEMINI_API_KEY'];
  if (!raw) return '';
  let val = raw.trim();
  if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
    val = val.slice(1, -1).trim();
  }
  if (!val || /^(MY_|YOUR_|REPLACE|TODO|CHANGEME|PLACEHOLDER|XXX|<)/i.test(val)) {
    return '';
  }
  return val;
}

export function hasGeminiApiKey(): boolean {
  return Boolean(readGeminiApiKey());
}

export function getGeminiClient(): GoogleGenAI {
  const apiKey = readGeminiApiKey();
  if (!apiKey) {
    throw new Error('Gemini API key is not configured on the server.');
  }
  if (!sharedAi || sharedAiKey !== apiKey) {
    sharedAi = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
    sharedAiKey = apiKey;
  }
  return sharedAi;
}

function isTransientAiError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /\b(429|503|502|504|ETIMEDOUT|ECONNRESET|fetch failed|UNAVAILABLE|RESOURCE_EXHAUSTED|timeout)\b/i.test(
    msg,
  );
}

async function withTimeoutAndRetry<T>(
  operation: () => Promise<T>,
  opts: { timeoutMs?: number; maxRetries?: number } = {},
): Promise<T> {
  const timeoutMs = opts.timeoutMs ?? 30_000;
  const maxRetries = opts.maxRetries ?? 1;
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const result = await Promise.race([
        operation(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('AI provider request timeout')), timeoutMs);
        }),
      ]);
      if (timer) clearTimeout(timer);
      return result;
    } catch (err) {
      if (timer) clearTimeout(timer);
      lastError = err;
      if (attempt < maxRetries && isTransientAiError(err)) {
        const delayMs = 400 * (attempt + 1);
        await new Promise((r) => setTimeout(r, delayMs));
        continue;
      }
      throw err;
    }
  }
  throw lastError;
}

const ALLOWED_APP_IDS: readonly AppId[] = [
  'files',
  'editor',
  'calculator',
  'browser',
  'images',
  'media',
  'settings',
  'terminal',
  'store',
  'lisa',
  'search',
  'notes',
  'clock',
  'palette',
  'downloads',
  'business',
];

const ALLOWED_WALLPAPERS = ['obsidian_peaks', 'carbon_wave', 'light_horizon'] as const;

export function resolveModelName(mode: LisaModelMode): string {
  switch (mode) {
    case 'flash-lite':
      return 'gemini-3.5-flash-lite';
    case 'helium':
    default:
      return 'gemini-helium';
  }
}

export const LISA_TOOLS = [
  {
    type: 'function' as const,
    name: 'open_os_app',
    description:
      'Open an application inside SHADOW LEGION OS. Never affects the user real device OS.',
    parameters: {
      type: 'object',
      properties: {
        appId: {
          type: 'string',
          enum: [...ALLOWED_APP_IDS],
          description: 'The app ID to open inside SHADOW LEGION OS.',
        },
      },
      required: ['appId'],
    },
  },
  {
    type: 'function' as const,
    name: 'close_os_app',
    description: 'Close an open application window inside SHADOW LEGION OS.',
    parameters: {
      type: 'object',
      properties: {
        appId: {
          type: 'string',
          enum: [...ALLOWED_APP_IDS],
          description: 'The app ID to close.',
        },
      },
      required: ['appId'],
    },
  },
  {
    type: 'function' as const,
    name: 'set_os_theme',
    description: 'Switch SHADOW LEGION OS appearance between dark and light mode.',
    parameters: {
      type: 'object',
      properties: {
        theme: {
          type: 'string',
          enum: ['dark', 'light'],
          description: 'Target theme mode.',
        },
      },
      required: ['theme'],
    },
  },
  {
    type: 'function' as const,
    name: 'set_os_wallpaper',
    description: 'Change the desktop wallpaper inside SHADOW LEGION OS.',
    parameters: {
      type: 'object',
      properties: {
        wallpaperId: {
          type: 'string',
          enum: [...ALLOWED_WALLPAPERS],
          description: 'Wallpaper identifier.',
        },
      },
      required: ['wallpaperId'],
    },
  },
  {
    type: 'function' as const,
    name: 'create_workspace_note',
    description: 'Create a new text or markdown note inside the virtual File Manager.',
    parameters: {
      type: 'object',
      properties: {
        title: {
          type: 'string',
          description: 'Filename for the note (e.g., Meeting Notes.md).',
        },
        content: {
          type: 'string',
          description: 'Text content of the note.',
        },
      },
      required: ['title', 'content'],
    },
  },
  {
    type: 'function' as const,
    name: 'create_workspace_folder',
    description: 'Create a new folder at the root of the virtual File Manager.',
    parameters: {
      type: 'object',
      properties: {
        folderName: {
          type: 'string',
          description: 'Name of the new folder.',
        },
      },
      required: ['folderName'],
    },
  },
  {
    type: 'function' as const,
    name: 'request_delete_file',
    description:
      'Request user approval to delete a file or folder inside the virtual File Manager. Never deletes automatically.',
    parameters: {
      type: 'object',
      properties: {
        fileName: {
          type: 'string',
          description: 'Name of the file to request deletion for.',
        },
      },
      required: ['fileName'],
    },
  },
  {
    type: 'function' as const,
    name: 'create_business_report',
    description:
      'Request approval to generate and save a structured Markdown business report in Files based on actual workspace records.',
    parameters: {
      type: 'object',
      properties: {
        title: {
          type: 'string',
          description: 'Report title (e.g. Monthly Business Report.md).',
        },
        content: {
          type: 'string',
          description: 'Markdown report content.',
        },
      },
      required: ['title', 'content'],
    },
  },
  {
    type: 'function' as const,
    name: 'search_workspace',
    description: 'Open Smart Search inside SHADOW LEGION OS with a semantic query.',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Semantic search query.',
        },
      },
      required: ['query'],
    },
  },
];

function extractThoughtSummary(steps: unknown[] | undefined): string | null {
  if (!Array.isArray(steps)) return null;
  const parts: string[] = [];
  for (const step of steps) {
    if (
      step &&
      typeof step === 'object' &&
      (step as { type?: string }).type === 'thought'
    ) {
      const summary = (step as { summary?: unknown }).summary;
      if (Array.isArray(summary)) {
        const text = summary
          .filter(
            (c): c is { type: 'text'; text: string } =>
              Boolean(c) &&
              typeof c === 'object' &&
              (c as { type?: string }).type === 'text' &&
              typeof (c as { text?: unknown }).text === 'string',
          )
          .map((c) => c.text)
          .join('')
          .trim();
        if (text) parts.push(text);
      }
    }
  }
  return parts.length > 0 ? parts.join('\n\n') : null;
}

function mapToolCallToAction(
  name: string,
  rawArgs: unknown,
): LisaActionCommand | null {
  if (!rawArgs || typeof rawArgs !== 'object') return null;
  const args = rawArgs as Record<string, unknown>;
  const id = `act-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

  switch (name) {
    case 'open_os_app': {
      const appId = String(args['appId'] ?? '');
      if (ALLOWED_APP_IDS.includes(appId as AppId)) {
        return { id, type: 'open_app', appId: appId as AppId };
      }
      return null;
    }
    case 'close_os_app': {
      const appId = String(args['appId'] ?? '');
      if (ALLOWED_APP_IDS.includes(appId as AppId)) {
        return { id, type: 'close_app', appId: appId as AppId };
      }
      return null;
    }
    case 'set_os_theme': {
      const theme = args['theme'];
      if (theme === 'dark' || theme === 'light') {
        return { id, type: 'set_theme', theme };
      }
      return null;
    }
    case 'set_os_wallpaper': {
      const wallpaperId = String(args['wallpaperId'] ?? '');
      if ((ALLOWED_WALLPAPERS as readonly string[]).includes(wallpaperId)) {
        return { id, type: 'set_wallpaper', wallpaperId };
      }
      return null;
    }
    case 'create_workspace_note': {
      const title = String(args['title'] ?? '').trim().slice(0, 120);
      const content = String(args['content'] ?? '').slice(0, 20000);
      if (title) {
        return { id, type: 'create_note', title, content };
      }
      return null;
    }
    case 'create_workspace_folder': {
      const folderName = String(args['folderName'] ?? '').trim().slice(0, 80);
      if (folderName) {
        return { id, type: 'create_folder', folderName };
      }
      return null;
    }
    case 'request_delete_file': {
      const fileName = String(args['fileName'] ?? '').trim().slice(0, 160);
      if (fileName) {
        return {
          id,
          type: 'delete_file',
          fileName,
          requiresApproval: true,
          approvalStatus: 'pending',
          description: `Delete "${fileName}" from OS Files`,
        };
      }
      return null;
    }
    case 'create_business_report': {
      const title = String(args['title'] ?? 'Business Report.md').trim().slice(0, 140);
      const content = String(args['content'] ?? '').slice(0, 25000);
      if (content) {
        return {
          id,
          type: 'create_business_report',
          title,
          content,
          requiresApproval: true,
          approvalStatus: 'pending',
          description: `Save report "${title}" to OS Files`,
        };
      }
      return null;
    }
    case 'search_workspace': {
      const query = String(args['query'] ?? '').trim().slice(0, 200);
      if (query) {
        return { id, type: 'search_workspace', query };
      }
      return null;
    }
    default:
      return null;
  }
}

export async function runLisaChat(options: {
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  prompt: string;
  modelMode: LisaModelMode;
  language: 'auto' | 'en' | 'hinglish';
  contextSummary?: string;
  attachedDocument?: { name: string; content: string } | null;
}): Promise<{
  reply: string;
  thoughtSummary: string | null;
  modelUsed: string;
  actions: LisaActionCommand[];
}> {
  const ai = getGeminiClient();
  const model = resolveModelName(options.modelMode);

  const langHint =
    options.language === 'hinglish'
      ? 'Always reply naturally in warm, clear Hinglish (Hindi written in Roman script mixed with English where natural).'
      : options.language === 'en'
        ? 'Reply clearly in English.'
        : 'Match the user language naturally: reply in English if asked in English, and natural Hinglish (Roman script Hindi + English) if asked in Hinglish or Hindi.';

  const docContext = options.attachedDocument
    ? `\nAttached user-selected document "${options.attachedDocument.name}":\n"""\n${options.attachedDocument.content.slice(0, 10000)}\n"""\n`
    : '';

  const systemInstruction = `You are LISA, the advanced OS Copilot built into SHADOW LEGION OS (developed by SHADOW LEGION).
${langHint}
Capabilities:
- Natural conversation in English and Hinglish.
- Code generation, code explanation, and error diagnosis (format code clearly inside fenced markdown blocks).
- Business analysis, inventory planning, workflow automation ideas, and project planning.
- Analyzing user-selected workspace documents when attached.
- Controlling ONLY allowlisted features inside the SHADOW LEGION OS browser workspace using the provided tools.
Safety rules:
- For destructive or major actions (deleting a file via request_delete_file, saving a generated report via create_business_report), always use the approval-gated tool so the user can review and click Approve.
- Never fabricate revenue, profit, or customer numbers that were not provided in the context.
- If a user asks you to control their real Android, iPhone, Windows, macOS, or Linux OS, terminal, or private local storage, politely explain that SHADOW LEGION OS operates safely inside the browser sandbox.
Available apps: File Manager (files), Text Editor (editor), Calculator (calculator), SHADOW Browser (browser), Download Manager (downloads), BUSINESS CENTER (business), Image Viewer (images), Media Player (media), Settings (settings), Terminal (terminal), App Store (store), Smart Search (search), Quick Notes (notes), Focus Timer (clock), Color Studio (palette).
Wallpapers: obsidian_peaks (Obsidian Peaks), carbon_wave (Anodized Carbon), light_horizon (Nordic Horizon).
${options.contextSummary ? `Workspace context:\n${options.contextSummary}` : ''}${docContext}`;

  const inputSteps: Array<Record<string, unknown>> = [];
  for (const msg of options.history.slice(-14)) {
    if (msg.role === 'user') {
      inputSteps.push({
        type: 'user_input',
        content: [{ type: 'text', text: msg.content }],
      });
    } else {
      inputSteps.push({
        type: 'model_output',
        content: [{ type: 'text', text: msg.content }],
      });
    }
  }
  inputSteps.push({
    type: 'user_input',
    content: [{ type: 'text', text: options.prompt }],
  });

  const generationConfig: Record<string, unknown> = {};
  if (options.modelMode === 'flash-lite') {
    generationConfig['thinking_level'] = 'minimal';
  }

  const turn1 = await withTimeoutAndRetry(
    () =>
      ai.interactions.create({
        model,
        input: inputSteps,
        system_instruction: systemInstruction,
        tools: LISA_TOOLS,
        store: false,
        stream: false,
        ...(Object.keys(generationConfig).length > 0
          ? { generation_config: generationConfig }
          : {}),
      } as Parameters<typeof ai.interactions.create>[0] & { stream: false }),
    { timeoutMs: 35_000, maxRetries: 1 },
  );

  type NonStreamInteraction = {
    steps?: Array<{
      type: string;
      id?: string;
      name?: string;
      arguments?: unknown;
      summary?: Array<{ type: string; text?: string }>;
    }>;
    output_text?: string;
  };

  const t1 = turn1 as unknown as NonStreamInteraction;
  const actions: LisaActionCommand[] = [];
  const functionCalls = (t1.steps ?? []).filter(
    (step) => step.type === 'function_call' && Boolean(step.id) && Boolean(step.name),
  );

  let finalInteraction: NonStreamInteraction = t1;
  let thoughtSummary = extractThoughtSummary(t1.steps);

  if (functionCalls.length > 0) {
    const resultSteps = functionCalls.map((call) => {
      const name = String(call.name ?? '');
      const action = mapToolCallToAction(name, call.arguments);
      if (action) actions.push(action);
      return {
        type: 'function_result' as const,
        call_id: String(call.id ?? ''),
        name,
        result: JSON.stringify(
          action
            ? {
                status: action.requiresApproval
                  ? 'awaiting_user_approval'
                  : 'queued_in_workspace',
                action,
              }
            : { status: 'rejected_not_allowlisted' },
        ),
      };
    });

    const turn2 = await withTimeoutAndRetry(
      () =>
        ai.interactions.create({
          model,
          input: [...inputSteps, ...(t1.steps ?? []), ...resultSteps],
          system_instruction: systemInstruction,
          tools: LISA_TOOLS,
          store: false,
          stream: false,
          ...(Object.keys(generationConfig).length > 0
            ? { generation_config: generationConfig }
            : {}),
        } as Parameters<typeof ai.interactions.create>[0] & { stream: false }),
      { timeoutMs: 35_000, maxRetries: 1 },
    );

    finalInteraction = turn2 as unknown as NonStreamInteraction;
    const turn2Thought = extractThoughtSummary(finalInteraction.steps);
    if (turn2Thought) {
      thoughtSummary = thoughtSummary
        ? `${thoughtSummary}\n\n${turn2Thought}`
        : turn2Thought;
    }
  }

  const reply =
    finalInteraction.output_text?.trim() ||
    (actions.length > 0
      ? 'Done! Please check the action status below.'
      : 'I could not generate a response for that request.');

  return {
    reply,
    thoughtSummary,
    modelUsed: model,
    actions,
  };
}

export async function analyzeBusinessRecords(summaryText: string, question?: string) {
  const ai = getGeminiClient();
  const prompt = question?.trim()
    ? `Business snapshot (real persisted records only — do NOT fabricate missing numbers):\n${summaryText}\n\nQuestion: ${question.trim()}`
    : `Analyze this real business snapshot carefully (do NOT fabricate numbers; note clearly if sample data is included or if records are sparse):\n${summaryText}\n\nProvide:\n1. Executive Summary\n2. Key Trends & Inventory Risks\n3. Expense & Profit Observations\n4. 3 Concrete Operational Improvements`;

  const interaction = await withTimeoutAndRetry(
    () =>
      ai.interactions.create({
        model: 'gemini-helium',
        input: prompt,
        system_instruction:
          'You are an objective business operations analyst inside SHADOW LEGION OS BUSINESS CENTER. Base every number strictly on the provided snapshot. Never invent revenue, customers, or margins. Be concise, structured, and actionable.',
        store: false,
      }),
    { timeoutMs: 40_000, maxRetries: 1 },
  );

  return {
    analysis: interaction.output_text?.trim() ?? 'No analysis returned.',
    modelUsed: 'gemini-helium',
  };
}

/**
 * Analyzes an uploaded PDF, Word (.docx), Excel (.xlsx), or PowerPoint (.pptx) document
 * using gemini-helium via @google/genai Interactions API.
 * Uses inlineData for files <= 8 MB and the Files API (with cleanup) for larger files.
 */
export async function analyzeDocumentBuffer(options: {
  fileName: string;
  mimeType: string;
  bytes: Uint8Array;
  mode: DocAnalysisMode;
  question?: string;
  language?: 'auto' | 'en' | 'hinglish';
}): Promise<DocAnalysisResponse> {
  const ai = getGeminiClient();
  const model = 'gemini-helium';
  const sizeBytes = options.bytes.byteLength;
  const useFilesApi = sizeBytes > INLINE_DOC_THRESHOLD_BYTES;

  const langHint =
    options.language === 'hinglish'
      ? 'Respond in clear, natural Hinglish (Roman script Hindi mixed with English technical/business terms).'
      : options.language === 'en'
        ? 'Respond clearly in English.'
        : 'Match the language of the user question (English or Hinglish); default to English if no question is given.';

  const systemInstruction = `You are LISA Document Analyst inside SHADOW LEGION OS.
${langHint}
Strict grounding rules:
- Base EVERY statement, figure, date, name, and table value strictly on the uploaded document "${options.fileName}".
- NEVER fabricate missing numbers, pages, citations, or facts. If a requested detail is not present in the document, explicitly state that it is not found in the document.
- Be concise, accurate, and well structured.`;

  const promptText =
    options.mode === 'extract'
      ? `Extract structured information strictly from "${options.fileName}". Capture the document title, type, concise summary, key points, named entities/metadata (dates, parties, invoice/doc numbers, amounts), any tables or key metrics, and concrete action items. Leave arrays empty when not present.`
      : options.mode === 'qa'
        ? `Answer the following question strictly based on "${options.fileName}". Cite section/page/sheet names when visible:\n\nQuestion: ${(options.question ?? '').trim() || 'What are the key takeaways?'}`
        : `Summarize "${options.fileName}" thoroughly for an executive reader. Provide:\n1. Concise Overview\n2. Key Points (bullets)\n3. Important Numbers, Dates, or Decisions (only if present in the document)\n4. Risks, Gaps, or Open Questions`;

  let uploadedFileName: string | null = null;
  try {
    let documentBlock: Record<string, unknown>;
    if (useFilesApi) {
      const arrayBuf = options.bytes.buffer.slice(
        options.bytes.byteOffset,
        options.bytes.byteOffset + options.bytes.byteLength,
      ) as ArrayBuffer;
      const blob = new Blob([arrayBuf], { type: options.mimeType });
      const uploaded = await withTimeoutAndRetry(
        () =>
          ai.files.upload({
            file: blob,
            config: {
              mimeType: options.mimeType,
              displayName: options.fileName,
            },
          }),
        { timeoutMs: 60_000, maxRetries: 1 },
      );
      if (!uploaded.uri || !uploaded.name) {
        throw new Error('Files API upload did not return a valid document URI.');
      }
      uploadedFileName = uploaded.name;
      documentBlock = {
        type: 'document',
        mime_type: options.mimeType,
        uri: uploaded.uri,
      };
    } else {
      documentBlock = {
        type: 'document',
        mime_type: options.mimeType,
        data: Buffer.from(options.bytes).toString('base64'),
      };
    }

    const extractSchema = {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Document title or filename if untitled.' },
        documentType: { type: 'string', description: 'Detected type such as invoice, contract, report, spreadsheet, or presentation.' },
        summary: { type: 'string', description: 'Concise factual summary grounded strictly in the document.' },
        keyPoints: {
          type: 'array',
          items: { type: 'string' },
          description: 'Core takeaways directly from the file.',
        },
        entities: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              label: { type: 'string' },
              value: { type: 'string' },
            },
            required: ['label', 'value'],
          },
          description: 'Dates, organizations, amounts, IDs, or key metadata extracted from the file.',
        },
        tablesOrMetrics: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              details: { type: 'string' },
            },
            required: ['name', 'details'],
          },
          description: 'Key metrics, totals, or summarized table rows found in the document.',
        },
        actionItems: {
          type: 'array',
          items: { type: 'string' },
          description: 'Explicit tasks, deadlines, or follow-ups mentioned in the file.',
        },
      },
      required: ['title', 'documentType', 'summary', 'keyPoints', 'entities', 'tablesOrMetrics', 'actionItems'],
    };

    const interaction = await withTimeoutAndRetry(
      () =>
        ai.interactions.create({
          model,
          input: [
            documentBlock,
            { type: 'text', text: promptText },
          ],
          system_instruction: systemInstruction,
          store: false,
          stream: false,
          ...(options.mode === 'extract'
            ? {
                response_format: {
                  type: 'text',
                  mime_type: 'application/json',
                  schema: extractSchema,
                },
              }
            : {}),
        } as Parameters<typeof ai.interactions.create>[0] & { stream: false }),
      { timeoutMs: 60_000, maxRetries: 1 },
    );

    const rawText = (interaction as unknown as { output_text?: string }).output_text?.trim() ?? '';
    if (!rawText) {
      throw new Error('The model returned an empty analysis for this document.');
    }

    let structured: StructuredDocExtraction | null = null;
    let answer = rawText;

    if (options.mode === 'extract') {
      try {
        const parsed = JSON.parse(rawText) as Partial<StructuredDocExtraction>;
        structured = {
          title: typeof parsed.title === 'string' && parsed.title.trim() ? parsed.title.trim() : options.fileName,
          documentType: typeof parsed.documentType === 'string' ? parsed.documentType : 'Document',
          summary: typeof parsed.summary === 'string' ? parsed.summary : '',
          keyPoints: Array.isArray(parsed.keyPoints) ? parsed.keyPoints.map(String) : [],
          entities: Array.isArray(parsed.entities)
            ? parsed.entities.map((e) => ({ label: String(e?.label ?? ''), value: String(e?.value ?? '') }))
            : [],
          tablesOrMetrics: Array.isArray(parsed.tablesOrMetrics)
            ? parsed.tablesOrMetrics.map((t) => ({ name: String(t?.name ?? ''), details: String(t?.details ?? '') }))
            : [],
          actionItems: Array.isArray(parsed.actionItems) ? parsed.actionItems.map(String) : [],
        };
        answer = structured.summary || rawText;
      } catch {
        structured = null;
      }
    }

    return {
      fileName: options.fileName,
      mimeType: options.mimeType,
      sizeBytes,
      mode: options.mode,
      transferMode: useFilesApi ? 'filesApi' : 'inlineData',
      modelUsed: model,
      answer,
      structured,
      analyzedAt: new Date().toISOString(),
    };
  } finally {
    if (uploadedFileName) {
      await ai.files.delete({ name: uploadedFileName }).catch(() => {});
    }
  }
}

export async function embedContents(
  contents: Array<
    string | { inlineData: { data: string; mimeType: string } }
  >,
): Promise<number[][]> {
  const ai = getGeminiClient();
  const result = await withTimeoutAndRetry(
    () =>
      ai.models.embedContent({
        model: 'gemini-embedding-2',
        contents,
      }),
    { timeoutMs: 25_000, maxRetries: 1 },
  );
  return (result.embeddings ?? []).map((e) => e.values ?? []);
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (!a.length || !b.length || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

export function formatGeminiError(error: unknown): {
  status: number;
  message: string;
} {
  const raw =
    error instanceof Error ? error.message : String(error ?? 'Unknown error');
  if (/API_KEY_INVALID|PERMISSION_DENIED|403/i.test(raw)) {
    return {
      status: 403,
      message:
        'Gemini API access requires a valid API key in Settings > Secrets.',
    };
  }
  if (/RESOURCE_EXHAUSTED|429|quota/i.test(raw)) {
    return {
      status: 429,
      message:
        'Quota limit reached. Try switching LISA to Flash Lite or retry shortly.',
    };
  }
  if (/timeout|ETIMEDOUT/i.test(raw)) {
    return {
      status: 504,
      message: 'The AI service timed out while responding. Please try again shortly.',
    };
  }
  if (/UNAVAILABLE|503|overloaded/i.test(raw)) {
    return {
      status: 503,
      message: 'The AI service is temporarily busy. Please retry in a few seconds.',
    };
  }
  if (/not configured/i.test(raw)) {
    return {
      status: 503,
      message:
        'Gemini API key is not configured. Please check Settings > Secrets.',
    };
  }
  return {
    status: 500,
    message: 'AI request failed unexpectedly. Please retry or switch to Flash Lite.',
  };
}
