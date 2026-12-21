import 'dotenv/config';
import express from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

interface FindShotRequestBody {
  imageBase64?: string;
  mimeType?: string;
  aspectRatio?: string;
  sceneHint?: string;
}

interface ChatHistoryItem {
  role: 'user' | 'assistant';
  text: string;
}

interface ChatRequestBody {
  message?: string;
  history?: ChatHistoryItem[];
  appContext?: Record<string, unknown>;
  imageBase64?: string;
  mimeType?: string;
}

interface BestShotCandidateInput {
  id: string;
  label: string;
  imageBase64: string;
  mimeType?: string;
}

interface BestShotRequestBody {
  candidates?: BestShotCandidateInput[];
  goal?: string;
}

interface UpscaleProfileRequestBody {
  imageBase64?: string;
  mimeType?: string;
  targetResolution?: string;
  sourceWidth?: number;
  sourceHeight?: number;
}

const VALID_LOOKS = ['portra', 'fuji', 'trix', 'cinestill', 'gold', 'polar', 'noir'] as const;

const UPSCALE_PROFILE_SCHEMA = {
  type: 'object',
  properties: {
    sharpness: {
      type: 'number',
      description: 'Edge-aware luminance sharpening amount from 15 to 90. Lower for portraits with soft skin, higher for architecture, foliage, or distant details.',
    },
    microContrast: {
      type: 'number',
      description: 'Subtle midtone clarity boost from 0 to 70 to restore crispness after enlarging.',
    },
    denoise: {
      type: 'number',
      description: 'Noise smoothing intensity on flat areas (sky, walls, skin) from 5 to 85.',
    },
    chromaSmooth: {
      type: 'number',
      description: 'Color-noise smoothing from 10 to 80 to keep shadow gradients clean.',
    },
    highlightProtect: {
      type: 'number',
      description: 'Protection against halos around bright highlights from 30 to 95.',
    },
    summary: {
      type: 'string',
      description: 'Short plain-English 6 to 14 word note explaining what the AI enhancement tuned for this exact photo.',
    },
  },
  required: ['sharpness', 'microContrast', 'denoise', 'chromaSmooth', 'highlightProtect', 'summary'],
};

const BEST_SHOT_SCHEMA = {
  type: 'object',
  properties: {
    winnerId: {
      type: 'string',
      description: 'Exact id of the single strongest candidate photo.',
    },
    headline: {
      type: 'string',
      description: 'Short 4 to 8 word plain-English verdict celebrating why the winning shot stands out.',
    },
    whyItWins: {
      type: 'string',
      description: 'Clear 1 to 2 sentence explanation comparing lighting, camera angle, framing, and mood.',
    },
    lightingSummary: {
      type: 'string',
      description: 'Brief plain-language description of the light direction, softness, and highlights (max 16 words).',
    },
    angleSummary: {
      type: 'string',
      description: 'Brief plain-language description of camera height, tilt, and perspective (max 16 words).',
    },
    nextShotTip: {
      type: 'string',
      description: 'One actionable tip to make the next capture even stronger (max 18 words).',
    },
    suggestedLook: {
      type: 'string',
      enum: [...VALID_LOOKS],
      description: 'Film look from Frame that best elevates the winning photo.',
    },
    suggestedAdjustments: {
      type: 'object',
      description: 'Gentle optional develop slider nudges (-40 to 40) for the winning photo.',
      properties: {
        brightness: { type: 'number' },
        contrast: { type: 'number' },
        highlights: { type: 'number' },
        shadows: { type: 'number' },
        warmth: { type: 'number' },
        tint: { type: 'number' },
        color: { type: 'number' },
        fade: { type: 'number' },
        vignette: { type: 'number' },
      },
      required: ['brightness', 'contrast', 'highlights', 'shadows', 'warmth'],
    },
    evaluations: {
      type: 'array',
      description: 'Evaluation of every candidate photo in order.',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          overallScore: { type: 'number', description: 'Score from 0 to 100.' },
          lighting: { type: 'number', description: 'Lighting quality 0 to 100.' },
          angle: { type: 'number', description: 'Angle and perspective 0 to 100.' },
          composition: { type: 'number', description: 'Framing and balance 0 to 100.' },
          sharpness: { type: 'number', description: 'Clarity and focal presence 0 to 100.' },
          color: { type: 'number', description: 'Color harmony and mood 0 to 100.' },
          strengths: { type: 'string', description: 'Max 12 words highlighting what works best.' },
          improvementTip: { type: 'string', description: 'Max 14 words suggesting one simple improvement.' },
          lightingNote: { type: 'string', description: 'Short 3 to 7 word note about lighting.' },
          angleNote: { type: 'string', description: 'Short 3 to 7 word note about angle.' },
          suggestedLook: { type: 'string', enum: [...VALID_LOOKS] },
          frame: {
            type: 'object',
            properties: {
              x: { type: 'number' },
              y: { type: 'number' },
              width: { type: 'number' },
              height: { type: 'number' },
            },
            required: ['x', 'y', 'width', 'height'],
          },
        },
        required: [
          'id',
          'overallScore',
          'lighting',
          'angle',
          'composition',
          'sharpness',
          'color',
          'strengths',
          'improvementTip',
          'lightingNote',
          'angleNote',
          'suggestedLook',
          'frame',
        ],
      },
    },
  },
  required: [
    'winnerId',
    'headline',
    'whyItWins',
    'lightingSummary',
    'angleSummary',
    'nextShotTip',
    'suggestedLook',
    'suggestedAdjustments',
    'evaluations',
  ],
};

const FIND_SHOT_SCHEMA = {
  type: 'object',
  properties: {
    frame: {
      type: 'object',
      description: 'Normalized rectangle inside the image (0.0 to 1.0) highlighting the strongest composition.',
      properties: {
        x: { type: 'number', description: 'Left edge from 0.0 to 0.7' },
        y: { type: 'number', description: 'Top edge from 0.0 to 0.7' },
        width: { type: 'number', description: 'Width from 0.25 to 0.92' },
        height: { type: 'number', description: 'Height from 0.25 to 0.92' },
      },
      required: ['x', 'y', 'width', 'height'],
    },
    prompt: {
      type: 'string',
      description: 'One short practical camera movement cue (2 to 6 words, plain English), e.g. "Step slightly left", "Move a touch closer", "Raise the camera", "Wait for the subject", or "Hold steady — lined up".',
    },
    secondaryTip: {
      type: 'string',
      description: 'One brief plain-language tip explaining the light or framing (max 14 words, no jargon).',
    },
    subject: {
      type: 'string',
      description: 'Short 2 to 4 word name of the main subject you framed.',
    },
    alignment: {
      type: 'string',
      enum: ['ready', 'adjust'],
      description: 'Use "ready" when the frame is already strong and balanced; "adjust" when a slight move improves it.',
    },
    idealPoseCategory: {
      type: 'string',
      enum: ['portrait', 'selfie', 'none'],
      description: 'Suggest "portrait" if a person is framed, "selfie" for close head-and-shoulders, otherwise "none".',
    },
    horizonHint: {
      type: 'string',
      enum: ['level', 'tilt_left', 'tilt_right'],
      description: 'Whether the camera horizon appears level or needs a slight tilt adjustment.',
    },
    suggestedLook: {
      type: 'string',
      enum: ['portra', 'fuji', 'trix', 'cinestill', 'gold', 'polar', 'noir'],
      description: 'Best matching film-inspired look for this lighting and mood.',
    },
  },
  required: [
    'frame',
    'prompt',
    'secondaryTip',
    'subject',
    'alignment',
    'idealPoseCategory',
    'horizonHint',
    'suggestedLook',
  ],
};

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '10mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.post('/api/find-shot', async (req, res) => {
    const body = (req.body ?? {}) as FindShotRequestBody;
    const rawBase64 = typeof body.imageBase64 === 'string' ? body.imageBase64 : '';
    const mimeType =
      body.mimeType === 'image/png' || body.mimeType === 'image/webp'
        ? body.mimeType
        : 'image/jpeg';
    const aspectRatio = typeof body.aspectRatio === 'string' ? body.aspectRatio : '3:4';

    if (!rawBase64) {
      res.status(400).json({ error: 'Missing camera frame image data.' });
      return;
    }

    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error: 'Scene analysis is temporarily unavailable. You can still resize or draw a frame manually.',
      });
      return;
    }

    const cleanedBase64 = rawBase64.replace(/^data:image\/[a-zA-Z+]+;base64,/, '').trim();
    if (!cleanedBase64 || cleanedBase64.length > 8_000_000) {
      res.status(400).json({ error: 'Camera frame image is invalid or too large.' });
      return;
    }

    const userPrompt = [
      `Analyze this viewfinder image and suggest the single most aesthetic composition inside it.`,
      `Target aspect ratio preference: ${aspectRatio}.`,
      body.sceneHint ? `Context hint: ${body.sceneHint}.` : '',
      `Pick a clean rectangle (x, y, width, height normalized 0..1) that trims distracting edges and puts the main subject on a strong rule-of-thirds intersection or balanced center.`,
      `Give a short, encouraging, beginner-friendly movement prompt like "Step left a touch", "Move closer", "Lower the camera slightly", "Wait for your subject", or "Hold steady — lined up". Avoid photography jargon.`,
    ]
      .filter(Boolean)
      .join(' ');

    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        system_instruction:
          'You are a calm, encouraging photographic composition coach for everyday smartphone photographers. Keep every cue brief, plain-spoken, and practical.',
        input: [
          {
            type: 'image',
            mime_type: mimeType,
            data: cleanedBase64,
          },
          {
            type: 'text',
            text: userPrompt,
          },
        ],
        generation_config: {
          thinking_level: 'low',
        },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: FIND_SHOT_SCHEMA,
        },
        store: false,
      });

      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        res.status(502).json({ error: 'Could not read composition suggestions from the scene.' });
        return;
      }

      const parsed = JSON.parse(rawText);
      const rawFrame = parsed?.frame ?? {};
      const width = clamp(Number(rawFrame.width ?? 0.72), 0.24, 0.94);
      const height = clamp(Number(rawFrame.height ?? 0.72), 0.24, 0.94);
      const x = clamp(Number(rawFrame.x ?? 0.14), 0.02, 0.98 - width);
      const y = clamp(Number(rawFrame.y ?? 0.14), 0.02, 0.98 - height);

      res.json({
        frame: { x, y, width, height },
        prompt: String(parsed.prompt || 'Hold steady — lined up').slice(0, 64),
        secondaryTip: String(
          parsed.secondaryTip || 'Keep the brightest light slightly to the side of your subject.'
        ).slice(0, 110),
        subject: String(parsed.subject || 'Main subject').slice(0, 48),
        alignment: parsed.alignment === 'ready' ? 'ready' : 'adjust',
        idealPoseCategory:
          parsed.idealPoseCategory === 'portrait' || parsed.idealPoseCategory === 'selfie'
            ? parsed.idealPoseCategory
            : 'none',
        horizonHint:
          parsed.horizonHint === 'tilt_left' || parsed.horizonHint === 'tilt_right'
            ? parsed.horizonHint
            : 'level',
        suggestedLook: [
          'portra',
          'fuji',
          'trix',
          'cinestill',
          'gold',
          'polar',
          'noir',
        ].includes(parsed.suggestedLook)
          ? parsed.suggestedLook
          : 'portra',
      });
    } catch (error: unknown) {
      const err = error as { status?: number; message?: string };
      console.error('Find a shot error:', err?.message || error);
      const status = typeof err?.status === 'number' ? err.status : 500;
      if (status === 429) {
        res.status(429).json({
          error: 'Scene guide is busy right now. Try again in a moment, or drag the frame yourself.',
        });
        return;
      }
      if (status === 400 || status === 403) {
        res.status(502).json({
          error: 'Scene analysis could not run with the current API key configuration.',
        });
        return;
      }
      res.status(500).json({
        error: 'Unable to analyze this frame right now. You can drag or draw a frame manually.',
      });
    }
  });

  app.post('/api/chat', async (req, res) => {
    const body = (req.body ?? {}) as ChatRequestBody;
    const message = typeof body.message === 'string' ? body.message.trim() : '';
    if (!message) {
      res.status(400).json({ error: 'Please type a message.' });
      return;
    }

    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error: 'The Frame assistant is temporarily unavailable. Check your API key configuration in Settings > Secrets.',
      });
      return;
    }

    const history = Array.isArray(body.history) ? body.history.slice(-16) : [];
    const ctx = body.appContext && typeof body.appContext === 'object' ? body.appContext : {};

    const contextSummary = Object.entries(ctx)
      .filter(([, v]) => v !== undefined && v !== null && v !== '')
      .map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`)
      .join('\n');

    const systemInstruction = [
      'You are Frame Support — a warm, concise, plain-spoken support agent and photography coach built into Frame (formerly Framed), a completely free, account-free iPhone photography and non-destructive film editing app.',
      'You remember the entire conversation with the user and answer follow-ups naturally without repeating yourself.',
      'App facts you know: Frame is 100% free with no subscriptions, ads, trials, or accounts. Photos and non-destructive edits are saved locally on the device in IndexedDB so original photos are never overwritten. Features include: Find a Shot (composition guide with draggable/resizable/drawable frame), Best Shot Finder (scores lighting, camera angles, composition, sharpness, and color to automatically pick the strongest photo), Pose Guide (portrait and selfie outlines), Camera controls (flash, timer, 3:4/4:5/1:1/9:16 ratios, tap-to-focus with exposure EV, optional manual shutter speed/ISO/white balance/focus lock with Return to Automatic, honest RAW detection), and Develop Studio (8 free film looks: Portra Glow, Fuji Air, Tri-X Mono, CineStill, Gold 200, Polar Fade, Noir Dusk, plus Original, strength slider, 10 tone adjustments, Compare Original, Undo/Redo, Reset, Save/Share full-quality exports).',
      'Keep replies helpful, friendly, and brief (usually 2–5 short sentences or quick steps). Avoid jargon unless the user asks for technical detail.',
      contextSummary ? `\nLive app context right now:\n${contextSummary}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    const inputSteps: Array<Record<string, unknown>> = [];

    for (const turn of history) {
      if (!turn || typeof turn.text !== 'string' || !turn.text.trim()) continue;
      if (turn.role === 'user') {
        inputSteps.push({
          type: 'user_input',
          content: [{ type: 'text', text: turn.text.trim().slice(0, 2000) }],
        });
      } else {
        inputSteps.push({
          type: 'model_output',
          content: [{ type: 'text', text: turn.text.trim().slice(0, 3000) }],
        });
      }
    }

    const latestContent: Array<Record<string, unknown>> = [];
    if (typeof body.imageBase64 === 'string' && body.imageBase64.trim()) {
      const cleaned = body.imageBase64.replace(/^data:image\/[a-zA-Z+]+;base64,/, '').trim();
      if (cleaned.length > 0 && cleaned.length <= 6_000_000) {
        const mime =
          body.mimeType === 'image/png' || body.mimeType === 'image/webp'
            ? body.mimeType
            : 'image/jpeg';
        latestContent.push({
          type: 'image',
          mime_type: mime,
          data: cleaned,
        });
      }
    }
    latestContent.push({ type: 'text', text: message.slice(0, 2000) });

    inputSteps.push({
      type: 'user_input',
      content: latestContent,
    });

    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        system_instruction: systemInstruction,
        input: inputSteps as never,
        generation_config: {
          thinking_level: 'low',
        },
        store: false,
      });

      const reply = interaction.output_text?.trim();
      if (!reply) {
        res.status(502).json({ error: 'The assistant returned an empty reply. Please try again.' });
        return;
      }

      res.json({ reply });
    } catch (error: unknown) {
      const err = error as { status?: number; message?: string };
      console.error('Support chat error:', err?.message || error);
      const status = typeof err?.status === 'number' ? err.status : 500;
      if (status === 429) {
        res.status(429).json({
          error: 'Frame Support is busy right now. Please try again in a moment.',
        });
        return;
      }
      if (status === 400 || status === 403) {
        res.status(502).json({
          error: 'Chat could not connect. Please check your API key in Settings > Secrets.',
        });
        return;
      }
      res.status(500).json({
        error: 'Unable to reach Frame Support right now. Please try again.',
      });
    }
  });

  app.post('/api/best-shot', async (req, res) => {
    const body = (req.body ?? {}) as BestShotRequestBody;
    const rawCandidates = Array.isArray(body.candidates) ? body.candidates : [];

    if (rawCandidates.length === 0) {
      res.status(400).json({ error: 'Provide at least one photo to analyze.' });
      return;
    }

    if (rawCandidates.length > 6) {
      res.status(400).json({ error: 'Please compare up to 6 photos at a time.' });
      return;
    }

    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error: 'Best Shot analysis is temporarily unavailable. Check Settings > Secrets.',
      });
      return;
    }

    const candidates = rawCandidates
      .map((c, idx) => ({
        id: typeof c.id === 'string' && c.id ? c.id : `shot-${idx + 1}`,
        label: typeof c.label === 'string' && c.label ? c.label.slice(0, 60) : `Shot ${idx + 1}`,
        mimeType:
          c.mimeType === 'image/png' || c.mimeType === 'image/webp' ? c.mimeType : 'image/jpeg',
        data:
          typeof c.imageBase64 === 'string'
            ? c.imageBase64.replace(/^data:image\/[a-zA-Z+]+;base64,/, '').trim()
            : '',
      }))
      .filter((c) => c.data.length > 0 && c.data.length <= 5_000_000);

    if (candidates.length === 0) {
      res.status(400).json({ error: 'No valid photo data was received.' });
      return;
    }

    const inputBlocks: Array<Record<string, unknown>> = [];
    for (const c of candidates) {
      inputBlocks.push({
        type: 'text',
        text: `Candidate id="${c.id}" label="${c.label}":`,
      });
      inputBlocks.push({
        type: 'image',
        mime_type: c.mimeType,
        data: c.data,
      });
    }

    const goalText = typeof body.goal === 'string' && body.goal.trim() ? body.goal.trim() : '';
    inputBlocks.push({
      type: 'text',
      text: [
        candidates.length === 1
          ? 'Analyze this photo deeply for lighting direction & softness, camera angle & perspective, composition balance, sharpness/clarity, and color harmony. Identify the single best crop frame inside it and gentle adjustment nudges to elevate it.'
          : `Compare these ${candidates.length} candidate photos carefully and pick the single BEST shot based on lighting quality, camera angle & perspective, composition balance, sharpness/focal presence, and color harmony.`,
        goalText ? `User goal: ${goalText}.` : '',
        'Use the exact candidate `id` values provided above in `winnerId` and `evaluations`.',
        'Scores must be honest integers from 0 to 100. Keep notes warm, practical, and free of technical jargon.',
        'For suggestedAdjustments, use gentle numeric values between -35 and +35.',
      ]
        .filter(Boolean)
        .join(' '),
    });

    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        system_instruction:
          'You are an expert editorial photo editor and director of photography. Evaluate images thoughtfully on lighting, camera angle, framing, sharpness, and color mood.',
        input: inputBlocks as never,
        generation_config: {
          thinking_level: 'low',
        },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: BEST_SHOT_SCHEMA,
        },
        store: false,
      });

      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        res.status(502).json({ error: 'Could not read the Best Shot analysis.' });
        return;
      }

      const parsed = JSON.parse(rawText);
      const validIdSet = new Set(candidates.map((c) => c.id));
      const rawEvals = Array.isArray(parsed.evaluations) ? parsed.evaluations : [];

      const evalMap = new Map<string, Record<string, unknown>>();
      for (const item of rawEvals) {
        if (item && typeof item.id === 'string') {
          evalMap.set(item.id, item as Record<string, unknown>);
        }
      }

      const normalizedCandidates = candidates.map((c) => {
        const ev = evalMap.get(c.id) ?? {};
        const rf = (ev.frame as Record<string, unknown>) ?? {};
        const fw = clamp(Number(rf.width ?? 0.78), 0.28, 0.96);
        const fh = clamp(Number(rf.height ?? 0.78), 0.28, 0.96);
        const fx = clamp(Number(rf.x ?? 0.11), 0.01, 0.99 - fw);
        const fy = clamp(Number(rf.y ?? 0.11), 0.01, 0.99 - fh);

        const lookRaw = String(ev.suggestedLook ?? 'portra');
        const suggestedLook = (VALID_LOOKS as readonly string[]).includes(lookRaw)
          ? lookRaw
          : 'portra';

        const lighting = Math.round(clamp(Number(ev.lighting ?? 78), 0, 100));
        const angle = Math.round(clamp(Number(ev.angle ?? 76), 0, 100));
        const composition = Math.round(clamp(Number(ev.composition ?? 78), 0, 100));
        const sharpness = Math.round(clamp(Number(ev.sharpness ?? 78), 0, 100));
        const color = Math.round(clamp(Number(ev.color ?? 78), 0, 100));
        const overallRaw = Number(ev.overallScore);
        const overallScore = Number.isFinite(overallRaw)
          ? Math.round(clamp(overallRaw, 0, 100))
          : Math.round((lighting + angle + composition + sharpness + color) / 5);

        return {
          id: c.id,
          label: c.label,
          overallScore,
          scores: { lighting, angle, composition, sharpness, color },
          strengths: String(ev.strengths || 'Balanced natural light and clean framing.').slice(0, 120),
          improvementTip: String(
            ev.improvementTip || 'Slightly adjust height or step closer to emphasize the subject.'
          ).slice(0, 140),
          lightingNote: String(ev.lightingNote || 'Soft natural light').slice(0, 72),
          angleNote: String(ev.angleNote || 'Natural eye-level perspective').slice(0, 72),
          suggestedLook,
          frame: { x: fx, y: fy, width: fw, height: fh },
        };
      });

      const highestScoring = [...normalizedCandidates].sort(
        (a, b) => b.overallScore - a.overallScore
      )[0];

      const winnerId =
        typeof parsed.winnerId === 'string' && validIdSet.has(parsed.winnerId)
          ? parsed.winnerId
          : highestScoring.id;

      const winner =
        normalizedCandidates.find((c) => c.id === winnerId) ?? highestScoring;

      const adjRaw = (parsed.suggestedAdjustments as Record<string, unknown>) ?? {};
      const clampAdj = (v: unknown) =>
        Number.isFinite(Number(v)) ? Math.round(clamp(Number(v), -35, 35)) : 0;

      const winnerLookRaw = String(parsed.suggestedLook ?? winner.suggestedLook);
      const suggestedLook = (VALID_LOOKS as readonly string[]).includes(winnerLookRaw)
        ? winnerLookRaw
        : winner.suggestedLook;

      res.json({
        winnerId: winner.id,
        winnerLabel: winner.label,
        headline: String(parsed.headline || `${winner.label} has the strongest light and angle`).slice(0, 96),
        whyItWins: String(parsed.whyItWins || winner.strengths).slice(0, 280),
        lightingSummary: String(parsed.lightingSummary || winner.lightingNote).slice(0, 140),
        angleSummary: String(parsed.angleSummary || winner.angleNote).slice(0, 140),
        nextShotTip: String(parsed.nextShotTip || winner.improvementTip).slice(0, 160),
        suggestedLook,
        suggestedAdjustments: {
          brightness: clampAdj(adjRaw.brightness),
          contrast: clampAdj(adjRaw.contrast),
          highlights: clampAdj(adjRaw.highlights),
          shadows: clampAdj(adjRaw.shadows),
          warmth: clampAdj(adjRaw.warmth),
          tint: clampAdj(adjRaw.tint),
          color: clampAdj(adjRaw.color),
          fade: Math.max(0, clampAdj(adjRaw.fade)),
          vignette: Math.max(0, clampAdj(adjRaw.vignette)),
        },
        candidates: normalizedCandidates,
        analyzedAt: Date.now(),
      });
    } catch (error: unknown) {
      const err = error as { status?: number; message?: string };
      console.error('Best shot error:', err?.message || error);
      const status = typeof err?.status === 'number' ? err.status : 500;
      if (status === 429) {
        res.status(429).json({
          error: 'Best Shot Finder is busy right now. Please try again shortly.',
        });
        return;
      }
      if (status === 400 || status === 403) {
        res.status(502).json({
          error: 'Best Shot analysis could not run. Please check your API key in Settings > Secrets.',
        });
        return;
      }
      res.status(500).json({
        error: 'Unable to evaluate photos right now. Please try again.',
      });
    }
  });

  app.post('/api/upscale-profile', async (req, res) => {
    const body = (req.body ?? {}) as UpscaleProfileRequestBody;
    const rawBase64 = typeof body.imageBase64 === 'string' ? body.imageBase64 : '';
    const mimeType =
      body.mimeType === 'image/png' || body.mimeType === 'image/webp'
        ? body.mimeType
        : 'image/jpeg';
    const targetResolution =
      typeof body.targetResolution === 'string' ? body.targetResolution.slice(0, 24) : '4k';
    const sourceWidth = Number.isFinite(Number(body.sourceWidth)) ? Math.round(Number(body.sourceWidth)) : 0;
    const sourceHeight = Number.isFinite(Number(body.sourceHeight)) ? Math.round(Number(body.sourceHeight)) : 0;

    if (!rawBase64) {
      res.status(400).json({ error: 'Missing photo preview for enhancement analysis.' });
      return;
    }

    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error: 'AI enhancement tuning is temporarily unavailable. Switch to Standard resize or try again shortly.',
      });
      return;
    }

    const cleanedBase64 = rawBase64.replace(/^data:image\/[a-zA-Z+]+;base64,/, '').trim();
    if (!cleanedBase64 || cleanedBase64.length > 6_000_000) {
      res.status(400).json({ error: 'Photo preview is invalid or too large.' });
      return;
    }

    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        system_instruction:
          'You are an image-restoration engineer tuning an edge-aware upscaler (bilateral denoise + chroma smoothing + luminance unsharp mask + midtone clarity). Analyze the actual photo content, noise, skin tones, lighting, and textures to pick ideal numeric settings without creating halos or crunchiness.',
        input: [
          {
            type: 'image',
            mime_type: mimeType,
            data: cleanedBase64,
          },
          {
            type: 'text',
            text: `Tune edge-aware upscaling parameters for this photograph (${sourceWidth && sourceHeight ? `${sourceWidth}x${sourceHeight}px ` : ''}going to ${targetResolution}). Keep portraits gentle on skin while preserving eyes/hair. Sharpen architecture, landscapes, and crisp textures thoughtfully. Return a brief plain-English summary of what you tuned.`,
          },
        ],
        generation_config: {
          thinking_level: 'low',
        },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: UPSCALE_PROFILE_SCHEMA,
        },
        store: false,
      });

      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        res.status(502).json({ error: 'Could not read enhancement profile.' });
        return;
      }

      const parsed = JSON.parse(rawText);
      res.json({
        sharpness: Math.round(clamp(Number(parsed.sharpness ?? 48), 15, 90)),
        microContrast: Math.round(clamp(Number(parsed.microContrast ?? 24), 0, 70)),
        denoise: Math.round(clamp(Number(parsed.denoise ?? 28), 5, 85)),
        chromaSmooth: Math.round(clamp(Number(parsed.chromaSmooth ?? 32), 10, 80)),
        highlightProtect: Math.round(clamp(Number(parsed.highlightProtect ?? 70), 30, 95)),
        summary: String(
          parsed.summary || 'Balanced edge crispness with smooth shadow gradients.'
        ).slice(0, 120),
      });
    } catch (error: unknown) {
      const err = error as { status?: number; message?: string };
      console.error('Upscale profile error:', err?.message || error);
      const status = typeof err?.status === 'number' ? err.status : 500;
      if (status === 429) {
        res.status(429).json({
          error: 'AI enhancement is busy right now. Try again shortly or use Standard resize.',
        });
        return;
      }
      if (status === 400 || status === 403) {
        res.status(502).json({
          error: 'AI enhancement could not connect. Check Settings > Secrets or use Standard resize.',
        });
        return;
      }
      res.status(500).json({
        error: 'Could not tune AI enhancement right now. You can still export with Standard resize.',
      });
    }
  });

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    const srcAssets = path.resolve(__dirname, 'src/assets');
    if (fs.existsSync(srcAssets) && !fs.existsSync(path.join(distDir, 'src/assets'))) {
      app.use('/src/assets', express.static(srcAssets));
    }
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Frame server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
