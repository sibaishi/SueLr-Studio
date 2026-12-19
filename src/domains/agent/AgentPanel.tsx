import {
  ArrowUp,
  CaretRight,
  Crosshair,
  File,
  Graph,
  Image,
  MagnifyingGlassPlus,
  Paperclip,
  PuzzlePiece,
  Stop,
  Trash,
  VideoCamera,
  X,
} from '@phosphor-icons/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import FileSourceButton from '@/domains/workflow/components/FileSourceButton';
import { useWorkflowConfirm } from '@/domains/workflow/components/WorkflowConfirmDialog';
import { readLibraryFile } from '@/domains/workflow/lib/addIoFiles';
import type { CanvasPlan, CanvasPlanTarget } from '@/domains/workflow/lib/agentCanvasPlan';
import { GENERATION_PARAMETER_LABELS, generationParameterText } from '@/domains/workflow/lib/generationReuse';
import { useWorkflowStore } from '@/domains/workflow/lib/store';
import { loadJSON, saveJSON } from '@/shared/runtime';
import { StatusNotice } from '@/ui/FeedbackPrimitives';
import { Select, ToggleSwitch } from '@/ui/FormPrimitives';
import { GlassSurface } from '@/ui/GlassSurface';
import { MediaPlayer } from '@/ui/MediaPlayer';
import { PanelButton, PanelSurface } from '@/ui/PanelPrimitives';
import AgentAttachment, { getAttachmentKind } from './AgentAttachment';
import AgentMarkdown from './AgentMarkdown';
import { AgentMediaPreview, type AgentPreview } from './AgentMediaPreview';
import {
  AgentComposer,
  AgentEmptyState,
  AgentMessage,
  AgentPanelHeader,
  AgentPlanCard,
  AgentReply,
} from './AgentPresentation';
import {
  buildAgentHistory,
  type ContentPart,
  type GeneratedMedia,
  type GenerationPlan,
  prepareAgentMessage,
  prepareCanvasOutputs,
  requestAgentChat,
  requestAgentGeneration,
} from './agentChat';
import { readAgentSessions, writeAgentSessions } from './agentSessions';
import { builtinSkills } from './builtinSkills';
import SkillLibrary from './SkillLibrary';
import { buildSkillCatalog, type PreviewSkill, parseSkill, readSkillPreview } from './skillPreview';
import { agentResizeEdges, useAgentWindow } from './useAgentWindow';
import './agent-panel.css';

type ModelOption = { value: string; label: string; configName?: string; group?: string };
const modelKinds = { chat: '对话模型', image: '图像模型', video: '视频模型' };
type ModelKind = keyof typeof modelKinds;
const modelOrder = ['chat', 'image', 'video'] as const;
const ARC_MODEL_IDS_KEY = 'suelr_arc_model_ids';
const ARC_SELECTED_SKILLS_KEY = 'suelr_arc_selected_skills';

const PLAN_PARAMETER_LABELS: Record<string, string> = {
  ...GENERATION_PARAMETER_LABELS,
  prompt: '提示词',
  model: '模型',
  mode: '生成类型',
  ratio: '画面比例',
  aspectRatio: '画面比例',
  imageResolution: '分辨率',
  resolution: '分辨率',
  duration: '时长（秒）',
  firstLastFrame: '首尾帧',
  generateAudio: '生成音频',
  watermark: '水印',
  n: '生成数量',
  outputFormat: '输出格式',
  output_format: '输出格式',
  systemPrompt: '系统提示词',
  text: '文本内容',
  label: '节点名称',
};

function readPersistedModelIds(): Partial<Record<ModelKind, string>> {
  const saved = loadJSON<unknown>(ARC_MODEL_IDS_KEY, {});
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return {};
  const record = saved as Record<string, unknown>;
  const result: Partial<Record<ModelKind, string>> = {};
  for (const kind of modelOrder) {
    if (typeof record[kind] === 'string' && record[kind]) result[kind] = record[kind];
  }
  return result;
}

function readPersistedSelectedSkills(availableSkills: PreviewSkill[]): string[] {
  const saved = loadJSON<unknown>(ARC_SELECTED_SKILLS_KEY, []);
  if (!Array.isArray(saved)) return [];
  const validIds = new Set(availableSkills.map(({ id }) => id));
  return [...new Set(saved.filter((item): item is string => typeof item === 'string' && validIds.has(item)))].slice(
    0,
    12,
  );
}

function extractSnapshotNodeLabels(summary: unknown): Record<string, string> {
  if (!summary || typeof summary !== 'object' || Array.isArray(summary)) return {};
  const canvas = (summary as Record<string, unknown>).canvas;
  if (!canvas || typeof canvas !== 'object' || Array.isArray(canvas)) return {};
  const nodes = (canvas as Record<string, unknown>).nodes;
  if (!Array.isArray(nodes)) return {};
  const labels: Record<string, string> = {};
  for (const node of nodes) {
    if (!node || typeof node !== 'object' || Array.isArray(node)) continue;
    const record = node as Record<string, unknown>;
    if (typeof record.id === 'string' && typeof record.name === 'string' && record.name.trim()) {
      labels[record.id] = record.name.trim();
    }
  }
  return labels;
}

function formatPlanSetting(key: string, value: unknown): string {
  const label = PLAN_PARAMETER_LABELS[key] ?? key;
  const formatted =
    typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
      ? generationParameterText(key, value)
      : String(value ?? '');
  return `${label}：${formatted}`;
}

type DraftMessage = {
  generation?: { plan: GenerationPlan; model: ModelOption; result?: GeneratedMedia };
  plan?: { changes: CanvasPlan; target: CanvasPlanTarget; applied?: boolean; textWriteFixed?: boolean };
  canvas?: {
    label: string;
    runId?: string;
    contentStart?: number;
    documentId?: string;
    workflowId?: string;
    nodeLabels?: Record<string, string>;
  };
  id: string;
  status: 'pending' | 'complete' | 'stopped' | 'failed';
  error?: string;
  text: string;
  attachments: File[];
  models: string[];
  skills: string[];
  content: ContentPart[];
  answer?: string;
};

type AgentSession = {
  id: string;
  messages: DraftMessage[];
  draft?: string;
  attachments?: File[];
  includeCanvas?: boolean;
};
type AgentWorkspace = { activeId: string; sessions: AgentSession[] };

function createSession(): AgentSession {
  return { id: crypto.randomUUID(), messages: [] };
}

export default function AgentPanel({
  hidden,
  motionState,
  floating,
  onToggleMode,
  onClose,
  models,
  captureCanvas,
  applyCanvasPlan,
  runCanvas,
}: {
  hidden: boolean;
  motionState: 'entering' | 'leaving';
  floating: boolean;
  onToggleMode: () => void;
  onClose: () => void;
  models: Record<ModelKind, ModelOption[]>;
  captureCanvas: (signal: AbortSignal) => Promise<{
    documentId: string;
    workflowId: string;
    label: string;
    runId?: string;
    summary: unknown;
    files: string[];
  }>;
  applyCanvasPlan: (plan: CanvasPlan, target: CanvasPlanTarget) => boolean;
  runCanvas: () => Promise<void>;
}) {
  const agentWindow = useAgentWindow();
  const confirm = useWorkflowConfirm();
  const bounds = floating ? agentWindow.bounds : undefined;
  const canvasNodes = useWorkflowStore((state) => state.nodes);
  const liveNodeLabels = useMemo(() => {
    const map = new Map<string, string>();
    for (const node of canvasNodes) {
      const raw = node.type === 'group' ? node.data?.title : node.data?.label;
      if (typeof raw === 'string' && raw.trim()) map.set(node.id, raw.trim());
    }
    return map;
  }, [canvasNodes]);
  const [modelIds, setModelIds] = useState<Partial<Record<ModelKind, string>>>(() => readPersistedModelIds());
  const [skills, setSkills] = useState<PreviewSkill[]>(() => [
    ...builtinSkills,
    ...loadJSON<PreviewSkill[]>('agent_skills', []),
  ]);
  const [autoSkills, setAutoSkills] = useState(() => loadJSON('agent_auto_skills', true));
  const [selectedSkills, setSelectedSkills] = useState<string[]>(() =>
    readPersistedSelectedSkills([...builtinSkills, ...loadJSON<PreviewSkill[]>('agent_skills', [])]),
  );
  const [openMenu, setOpenMenu] = useState<'models' | 'skills' | null>(null);
  const [skillError, setSkillError] = useState('');
  const menuRoot = useRef<HTMLDivElement>(null);
  const modelTrigger = useRef<HTMLButtonElement>(null);
  const skillTrigger = useRef<HTMLButtonElement>(null);
  const skillPicker = useRef<HTMLInputElement>(null);
  function selectedModel(kind: ModelKind) {
    return models[kind].find((option) => option.value === modelIds[kind]) ?? models[kind][0];
  }
  const activeChatModel = selectedModel('chat');

  useEffect(() => {
    setModelIds((current) => {
      let changed = false;
      const next: Partial<Record<ModelKind, string>> = { ...current };
      for (const kind of modelOrder) {
        const storedId = current[kind];
        if (storedId && models[kind].length > 0 && !models[kind].some((option) => option.value === storedId)) {
          delete next[kind];
          changed = true;
        }
      }
      return changed ? next : current;
    });
  }, [models]);

  useEffect(() => {
    saveJSON(ARC_MODEL_IDS_KEY, modelIds);
  }, [modelIds]);

  useEffect(() => {
    saveJSON(ARC_SELECTED_SKILLS_KEY, selectedSkills);
  }, [selectedSkills]);

  const [draft, setDraft] = useState('');
  const [attachments, setAttachments] = useState<File[]>([]);
  const [workspace, setWorkspace] = useState<AgentWorkspace>(() => {
    const session = createSession();
    return { activeId: session.id, sessions: [session] };
  });
  const [sessionListOpen, setSessionListOpen] = useState(false);
  const [storageState, setStorageState] = useState<'loading' | 'ready' | 'unavailable'>('loading');
  const [storageError, setStorageError] = useState(false);
  const session = workspace.sessions.find(({ id }) => id === workspace.activeId) ?? workspace.sessions[0];
  const messages = session.messages;
  const includeCanvas = session.includeCanvas ?? true;
  const pendingPersistPayloadRef = useRef<AgentWorkspace | null>(null);

  function setMessages(update: (current: DraftMessage[]) => DraftMessage[]) {
    setWorkspace((current) => ({
      ...current,
      sessions: current.sessions.map((item) =>
        item.id === session.id ? { ...item, messages: update(item.messages) } : item,
      ),
    }));
  }

  useEffect(() => {
    let active = true;
    readAgentSessions<AgentWorkspace>()
      .then((saved) => {
        if (!active) return;
        const restored = saved?.sessions.find(({ id }) => id === saved.activeId);
        if (saved && restored) {
          setWorkspace({
            ...saved,
            sessions: saved.sessions.map((item) => ({
              ...item,
              messages: item.messages.map((message) =>
                message.status === 'pending' ? { ...message, status: 'stopped' } : message,
              ),
            })),
          });
          setDraft(restored.draft ?? '');
          setAttachments(restored.attachments ?? []);
        }
        setStorageState('ready');
      })
      .catch(() => {
        if (active) setStorageState('unavailable');
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (storageState !== 'ready') return;
    let active = true;
    const payload: AgentWorkspace = {
      ...workspace,
      sessions: workspace.sessions.map((item) =>
        item.id === workspace.activeId ? { ...item, draft, attachments } : item,
      ),
    };
    pendingPersistPayloadRef.current = payload;

    const timer = window.setTimeout(() => {
      const snapshot = pendingPersistPayloadRef.current;
      if (!snapshot) return;
      pendingPersistPayloadRef.current = null;
      writeAgentSessions(snapshot)
        .then(() => {
          if (active) setStorageError(false);
        })
        .catch(() => {
          if (active) setStorageError(true);
        });
    }, 350);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [workspace, draft, attachments, storageState]);

  useEffect(() => {
    const flushPendingSessions = () => {
      const snapshot = pendingPersistPayloadRef.current;
      if (!snapshot) return;
      pendingPersistPayloadRef.current = null;
      void writeAgentSessions(snapshot).catch(() => undefined);
    };
    window.addEventListener('beforeunload', flushPendingSessions);
    return () => {
      window.removeEventListener('beforeunload', flushPendingSessions);
      flushPendingSessions();
    };
  }, []);
  const picker = useRef<HTMLInputElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const timeline = useRef<HTMLDivElement>(null);
  const pending = useRef<AbortController>(null);
  const [mediaPreview, setMediaPreview] = useState<AgentPreview>();
  const [generatingId, setGeneratingId] = useState<string>();
  const [streamState, setStreamState] = useState<{ messageId: string; steps: string[]; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [savedReplies, setSavedReplies] = useState<string[]>([]);
  const canSend = storageState !== 'loading' && Boolean(activeChatModel && (draft.trim() || attachments.length));

  const latestPendingPlanMessage = useMemo(() => {
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const candidate = messages[index];
      if (candidate.plan && !candidate.plan.applied) return candidate;
    }
    return undefined;
  }, [messages]);

  useEffect(() => {
    if (latestPendingPlanMessage?.plan) {
      const plan = latestPendingPlanMessage.plan.changes;
      const summary = latestPendingPlanMessage.canvas?.label || `${plan.operations.length} 项画布变更`;
      window.dispatchEvent(
        new CustomEvent('workflow:arc-pending-plan', {
          detail: {
            plan,
            messageId: latestPendingPlanMessage.id,
            summary,
          },
        }),
      );
    } else {
      window.dispatchEvent(new CustomEvent('workflow:arc-pending-plan', { detail: null }));
    }
  }, [session.id, latestPendingPlanMessage]);

  useEffect(
    () => () => {
      window.dispatchEvent(new CustomEvent('workflow:arc-pending-plan', { detail: null }));
    },
    [],
  );

  useEffect(() => () => pending.current?.abort(), []);
  useEffect(() => {
    saveJSON(
      'agent_skills',
      skills.filter(({ id, instructions }) => instructions && !builtinSkills.some((skill) => skill.id === id)),
    );
  }, [skills]);

  function stop() {
    pending.current?.abort();
    pending.current = null;
    setMessages((current) =>
      current.map((message) => (message.status === 'pending' ? { ...message, status: 'stopped' } : message)),
    );
    setStreamState(null);
    setBusy(false);
    setGeneratingId(undefined);
  }

  function switchSession(target: AgentSession, create = false, removeId?: string) {
    if (storageState === 'loading') return;
    stop();
    setWorkspace((current) => {
      const sessions = current.sessions
        .filter((item) => item.id !== removeId)
        .map((item) => (item.id === current.activeId ? { ...item, draft, attachments } : item));
      return { activeId: target.id, sessions: create ? [target, ...sessions] : sessions };
    });
    setSessionListOpen(false);
    setOpenMenu(null);
    setError('');
    setMediaPreview(undefined);
    setDraft(target.draft ?? '');
    setAttachments(target.attachments ?? []);
    composer.current?.focus();
  }

  async function deleteSession(id: string) {
    if (storageState === 'loading') return;
    const confirmed = await confirm({
      title: '删除这段对话？',
      message: '将移除这段对话的消息、附件记录和草稿，删除后无法撤回。',
      confirmText: '删除',
      cancelText: '取消',
      tone: 'danger',
    });
    if (!confirmed) return;

    if (id === session.id) {
      const next = workspace.sessions.find((item) => item.id !== id);
      switchSession(next ?? createSession(), !next, id);
    } else {
      setWorkspace((current) => ({ ...current, sessions: current.sessions.filter((item) => item.id !== id) }));
    }
  }

  function addSkill(skill: PreviewSkill) {
    setSkills((current) => [...current, skill]);
    setSelectedSkills((current) => [...current, skill.id].slice(0, 12));
  }

  useEffect(() => {
    if (!hidden && timeline.current) timeline.current.scrollTop = timeline.current.scrollHeight;
  }, [hidden, messages, busy, error, streamState]);

  useEffect(() => {
    if (!openMenu || hidden) return;
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !menuRoot.current?.contains(event.target)) setOpenMenu(null);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [hidden, openMenu]);

  async function generate(message: DraftMessage) {
    if (!message.generation || message.generation.result || pending.current) return;
    const { model, plan } = message.generation;
    const controller = new AbortController();
    pending.current = controller;
    setGeneratingId(message.id);
    setBusy(true);
    setError('');
    try {
      const result = await requestAgentGeneration(model.value, plan, controller.signal);
      if (controller.signal.aborted) return;
      setMessages((current) =>
        current.map((turn) => (turn.id === message.id ? { ...turn, generation: { model, plan, result } } : turn)),
      );
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : '生成失败。');
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setBusy(false);
        setGeneratingId(undefined);
      }
    }
  }

  function applyPlanById(messageId: string, forceRun = false) {
    const targetMessage = messages.find((item) => item.id === messageId);
    const plan = targetMessage?.plan;
    if (
      !plan ||
      (plan.applied && (plan.textWriteFixed || !plan.changes.operations.every(({ kind }) => kind === 'update')))
    )
      return;
    try {
      const shouldRun = applyCanvasPlan(plan.changes, plan.target);
      setError('');
      setMessages((current) =>
        current.map((turn) =>
          turn.id === messageId ? { ...turn, plan: { ...plan, applied: true, textWriteFixed: true } } : turn,
        ),
      );
      if (shouldRun || forceRun)
        void runCanvas().catch((failure) => {
          setError(failure instanceof Error ? failure.message : '无法运行画布。');
        });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '无法应用画布方案。');
    }
  }

  const applyPlanRef = useRef(applyPlanById);
  applyPlanRef.current = applyPlanById;

  useEffect(() => {
    const handleApplyPlan = (event: Event) => {
      const detail = (event as CustomEvent<{ messageId?: string; run?: boolean }>).detail;
      if (detail?.messageId) applyPlanRef.current(detail.messageId, Boolean(detail.run));
    };
    window.addEventListener('workflow:arc-apply-plan', handleApplyPlan);
    return () => window.removeEventListener('workflow:arc-apply-plan', handleApplyPlan);
  }, []);

  async function send(overrideText?: string) {
    const model = selectedModel('chat');
    const isExternal = overrideText !== undefined;
    const text = (isExternal ? overrideText : draft).trim();
    const sendAttachments = isExternal ? [] : attachments;
    if (storageState === 'loading' || !model || (!text && !sendAttachments.length) || pending.current) return;

    const image = selectedModel('image');
    const video = selectedModel('video');
    const generationModels = { image, video };
    const generationKinds = (['image', 'video'] as const).filter((kind) => generationModels[kind]);
    const controller = new AbortController();
    pending.current = controller;
    const { signal } = controller;
    const enabledSkills = skills.filter(({ id }) => selectedSkills.includes(id));
    const message: DraftMessage = {
      id: crypto.randomUUID(),
      status: 'pending',
      text,
      attachments: sendAttachments,
      models: [model.label],
      skills: enabledSkills.map(({ name }) => name),
      content: [],
    };
    const skillCatalog = buildSkillCatalog(skills, selectedSkills, autoSkills);
    setBusy(true);
    setError('');
    setOpenMenu(null);
    setStreamState({ messageId: message.id, steps: [], text: '' });
    setMessages((current) => [...current, message]);
    if (!isExternal) {
      setDraft('');
      setAttachments([]);
    }
    try {
      let planTarget: CanvasPlanTarget | undefined;
      const snapshot = includeCanvas ? await captureCanvas(signal) : undefined;
      const content = await prepareAgentMessage(text, sendAttachments, signal);
      if (snapshot) {
        const contentStart = content.length;
        const nodeLabels = extractSnapshotNodeLabels(snapshot.summary);
        planTarget = {
          documentId: snapshot.documentId,
          workflowId: snapshot.workflowId,
          models: {
            chat: model.value,
            image: selectedModel('image')?.value,
            video: selectedModel('video')?.value,
          },
        };
        const context = JSON.stringify(snapshot.summary);
        content.push({
          type: 'text',
          text: `以下是应用为本轮附带的只读画布快照。请区分当前编辑状态与历史运行记录。\n${context.slice(0, 30000)}${context.length > 30000 ? '\n[快照已截断]' : ''}`,
        });
        if (content.length <= 13) content.push(...(await prepareCanvasOutputs(snapshot.files, signal)));
        setMessages((current) =>
          current.map((turn) =>
            turn.id === message.id
              ? {
                  ...turn,
                  canvas: {
                    label: snapshot.label,
                    runId: snapshot.runId,
                    contentStart,
                    documentId: snapshot.documentId,
                    workflowId: snapshot.workflowId,
                    nodeLabels,
                  },
                }
              : turn,
          ),
        );
      }
      signal.throwIfAborted();
      const result = await requestAgentChat(
        model.value,
        buildAgentHistory(
          content,
          messages
            .filter((turn) => turn.status === 'complete')
            .map((turn) => {
              if (!turn.canvas) return turn;
              const { contentStart } = turn.canvas;
              const content: ContentPart[] =
                contentStart === undefined
                  ? [
                      ...(turn.text ? [{ type: 'text' as const, text: turn.text }] : []),
                      ...turn.attachments.map(({ name }) => ({ type: 'text' as const, text: `参考附件：${name}` })),
                    ]
                  : turn.content.slice(0, contentStart);
              return { content, answer: turn.answer };
            }),
          [],
        ),
        [],
        signal,
        Boolean(planTarget),
        generationKinds,
        skillCatalog,
        {
          onStep: (label) => {
            if (signal.aborted) return;
            setStreamState((current) => {
              if (!current || current.messageId !== message.id) return current;
              const steps = current.steps.at(-1) === label ? current.steps : [...current.steps, label];
              return { ...current, steps };
            });
          },
          onDelta: (chunk) => {
            if (signal.aborted) return;
            setStreamState((current) =>
              current && current.messageId === message.id ? { ...current, text: current.text + chunk } : current,
            );
          },
        },
      );
      if (signal.aborted) return;
      const generationModel = result.generation && generationModels[result.generation.kind];
      setMessages((current) =>
        current.map((turn) =>
          turn.id === message.id
            ? {
                ...turn,
                content,
                answer: result.answer,
                status: 'complete',
                skills: result.usedSkills
                  ? skills.filter(({ id }) => result.usedSkills?.includes(id)).map(({ name }) => name)
                  : turn.skills,
                generation:
                  result.generation && generationModel
                    ? { plan: result.generation, model: generationModel }
                    : undefined,
                plan: result.plan && planTarget ? { changes: result.plan, target: planTarget } : undefined,
              }
            : turn,
        ),
      );
    } catch (failure) {
      if (!signal.aborted) {
        const detail = failure instanceof Error ? failure.message : '无法获取弧光的回复。';
        setMessages((current) =>
          current.map((turn) => (turn.id === message.id ? { ...turn, status: 'failed', error: detail } : turn)),
        );
      }
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setStreamState(null);
        setBusy(false);
      }
    }
  }

  const queuedPromptRef = useRef<{ prompt: string; autoSend: boolean } | null>(null);
  const handleExternalPromptRef = useRef<(detail: { prompt: string; autoSend?: boolean }) => void>(() => {});
  handleExternalPromptRef.current = (detail) => {
    const promptText = detail.prompt.trim();
    if (!promptText) return;
    if (storageState === 'loading') {
      queuedPromptRef.current = { prompt: promptText, autoSend: Boolean(detail.autoSend) };
      return;
    }
    if (detail.autoSend && !busy && !pending.current && selectedModel('chat')) {
      void send(promptText);
      return;
    }
    setDraft(promptText);
    window.requestAnimationFrame(() => composer.current?.focus());
  };

  useEffect(() => {
    const handleArcPrompt = (event: Event) => {
      const detail = (event as CustomEvent<{ prompt?: string; autoSend?: boolean }>).detail;
      if (typeof detail?.prompt === 'string' && detail.prompt.trim()) {
        handleExternalPromptRef.current({ prompt: detail.prompt, autoSend: detail.autoSend });
      }
    };
    window.addEventListener('workflow:arc-prompt', handleArcPrompt);
    return () => window.removeEventListener('workflow:arc-prompt', handleArcPrompt);
  }, []);

  useEffect(() => {
    if (storageState === 'loading' || !queuedPromptRef.current) return;
    const queued = queuedPromptRef.current;
    queuedPromptRef.current = null;
    handleExternalPromptRef.current(queued);
  }, [storageState]);

  return (
    <PanelSurface
      glass
      ref={agentWindow.panel}
      hidden={hidden}
      inert={hidden || motionState === 'leaving'}
      className={`workflow-panel agent-panel ${floating ? 'agent-panel--floating' : `workflow-results workflow-results--${motionState}`}`}
      style={bounds ? { left: bounds.x, top: bounds.y, width: bounds.width, height: bounds.height } : undefined}
      aria-label="弧光"
      data-testid="workflow-agent-panel"
    >
      <AgentPanelHeader
        floating={floating}
        sessionsOpen={sessionListOpen}
        loading={storageState === 'loading'}
        onSessions={() => setSessionListOpen(!sessionListOpen)}
        onNew={() => switchSession(createSession(), true)}
        onToggleMode={() => {
          if (!floating) agentWindow.place();
          onToggleMode();
        }}
        onClose={onClose}
        onPointerDown={floating ? (event) => agentWindow.begin(event) : undefined}
        onPointerMove={agentWindow.move}
        onPointerUp={agentWindow.end}
        onPointerCancel={agentWindow.end}
        onLostPointerCapture={agentWindow.end}
      />
      {sessionListOpen && (
        <nav className="agent-panel__session-list" aria-label="对话列表">
          {workspace.sessions.map((item) => {
            const first = item.messages[0];
            const title = first?.text.trim() || first?.attachments[0]?.name || '新会话';
            return (
              <div className="agent-panel__session-row" key={item.id}>
                <button
                  type="button"
                  aria-current={item.id === session.id ? 'true' : undefined}
                  title={title}
                  onClick={() => {
                    if (item.id === session.id) setSessionListOpen(false);
                    else switchSession(item);
                  }}
                >
                  {title}
                </button>
                <button
                  type="button"
                  aria-label={`删除对话：${title}`}
                  title="删除对话"
                  disabled={storageState === 'loading'}
                  onClick={() => void deleteSession(item.id)}
                >
                  <Trash size={15} />
                </button>
              </div>
            );
          })}
        </nav>
      )}
      {(storageError || storageState === 'unavailable') && (
        <StatusNotice className="ui-status-notice--compact" role="status">
          当前无法保存会话，刷新前请保留需要的内容。
        </StatusNotice>
      )}
      <div ref={timeline} className="workflow-panel__body agent-panel__timeline" role="log" aria-label="对话">
        {messages.length === 0 ? (
          <AgentEmptyState
            disabled={busy || storageState === 'loading'}
            onStarter={(text) => {
              setDraft(text);
              composer.current?.focus();
            }}
          />
        ) : (
          messages.map((message) => (
            <article className="agent-panel__turn" key={message.id}>
              <AgentMessage>
                {message.attachments.map((file, fileIndex) => (
                  <AgentAttachment key={fileIndex} file={file} />
                ))}
                {message.text && <div>{message.text}</div>}
                {message.canvas && <div className="agent-panel__message-options">画布 · {message.canvas.label}</div>}
                {(message.models.length > 0 || message.skills.length > 0) && (
                  <div className="agent-panel__message-options">
                    {[...message.models, ...message.skills].filter(Boolean).join(' · ')}
                  </div>
                )}
              </AgentMessage>
              {message.answer && (
                <AgentReply>
                  <AgentMarkdown source={message.answer} />
                  {/```(?:markdown|md)?[ \t]*\r?\n---[ \t]*\r?\n/.test(message.answer) && (
                    <button
                      type="button"
                      disabled={savedReplies.includes(message.answer)}
                      onClick={() => {
                        const answer = message.answer;
                        const source = answer?.match(/```(?:markdown|md)?[ \t]*\r?\n(---[\s\S]+?)\r?\n```/)?.[1];
                        if (!source || !answer) return;
                        try {
                          addSkill(parseSkill(source));
                          setSavedReplies((current) => [...current, answer]);
                        } catch (failure) {
                          setError(failure instanceof Error ? failure.message : '无法保存 Skill。');
                        }
                      }}
                    >
                      {savedReplies.includes(message.answer) ? '已保存' : '保存为 Skill'}
                    </button>
                  )}
                </AgentReply>
              )}
              {message.generation && (
                <AgentPlanCard className="agent-panel__generation" aria-label="生成方案">
                  <h3>{message.generation.plan.kind === 'image' ? '直接生成图像' : '直接生成视频'}</h3>
                  <p className="agent-panel__generation-meta">
                    {message.generation.model.label} · {message.generation.plan.ratio ?? '自动比例'}
                    {message.generation.plan.kind === 'image'
                      ? ` · ${message.generation.plan.count ?? 1} 张`
                      : ` · ${message.generation.plan.duration ?? 5} 秒`}
                  </p>
                  <details>
                    <summary>
                      <CaretRight size={12} aria-hidden="true" />
                      提示词
                    </summary>
                    <div>{message.generation.plan.prompt}</div>
                  </details>
                  {message.generation.result ? (
                    <div className="agent-panel__generation-media">
                      {(() => {
                        const generationResult = message.generation.result;
                        return generationResult.urls.map((url, index) => {
                          const kind = generationResult.kind;
                          const name = `生成${kind === 'image' ? '图像' : '视频'} ${index + 1}`;
                          const open = () => setMediaPreview({ kind, name, source: url });
                          return (
                            // biome-ignore lint/a11y/noStaticElementInteractions: Double-click is a pointer shortcut; the card also has a keyboard-accessible preview button.
                            <div className="agent-panel__generation-item" key={index} onDoubleClick={open}>
                              {kind === 'image' ? <img src={url} alt={name} /> : <MediaPlayer kind="video" src={url} />}
                              <div className="agent-panel__generation-item-actions">
                                <button
                                  type="button"
                                  className="agent-backfill-trigger"
                                  title={`将 ${name} 回填到画布`}
                                  aria-label={`回填到画布：${name}`}
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    window.dispatchEvent(
                                      new CustomEvent('workflow:backfill-media', {
                                        detail: { url, kind, name },
                                      }),
                                    );
                                  }}
                                >
                                  回填到画布
                                </button>
                                <button
                                  type="button"
                                  className="agent-preview-trigger"
                                  title={`查看 ${name}`}
                                  aria-label={`查看 ${name}`}
                                  onClick={open}
                                >
                                  <MagnifyingGlassPlus size={16} aria-hidden="true" />
                                </button>
                              </div>
                            </div>
                          );
                        });
                      })()}
                    </div>
                  ) : (
                    <PanelButton disabled={busy} onClick={() => void generate(message)}>
                      {generatingId === message.id ? '生成中…' : '确认生成'}
                    </PanelButton>
                  )}
                </AgentPlanCard>
              )}
              {message.plan &&
                (() => {
                  const planData = message.plan;
                  const refLabels = new Map<string, string>();
                  for (const op of planData.changes.operations) {
                    if (op.kind === 'add' && op.ref && op.label) refLabels.set(op.ref, op.label);
                  }
                  const resolveNodeName = (nodeId: string) => {
                    const label =
                      refLabels.get(nodeId) || liveNodeLabels.get(nodeId) || message.canvas?.nodeLabels?.[nodeId];
                    return label ? `「${label}」` : nodeId;
                  };
                  return (
                    <AgentPlanCard aria-label="画布修改方案">
                      <strong>画布修改方案</strong>
                      <ol>
                        {planData.changes.operations.map((operation, index) => (
                          <li key={index}>
                            {operation.kind === 'add' && (
                              <>
                                添加「{operation.label}」（{operation.type === 'io' ? 'IO' : 'AI'}）
                              </>
                            )}
                            {operation.kind === 'update' && (
                              <>
                                修改{resolveNodeName(operation.nodeId)}
                                {operation.label && ` · ${operation.label}`}
                              </>
                            )}
                            {operation.kind === 'connect' && (
                              <>
                                连接{resolveNodeName(operation.source)} → {resolveNodeName(operation.target)}
                              </>
                            )}
                            {operation.kind === 'disconnect' && (
                              <>
                                断开{resolveNodeName(operation.source)} → {resolveNodeName(operation.target)}
                              </>
                            )}
                            {operation.kind === 'clear' && '清空当前画布的全部节点和连线'}
                            {operation.kind === 'remove' && <>删除节点{resolveNodeName(operation.nodeId)}</>}
                            {operation.kind === 'disable' && (
                              <>
                                {operation.disabled ? '禁用' : '启用'}
                                {resolveNodeName(operation.nodeId)}
                              </>
                            )}
                            {operation.kind === 'move' && (
                              <>
                                移动{resolveNodeName(operation.nodeId)}到 ({operation.x}, {operation.y})
                              </>
                            )}
                            {operation.kind === 'run' && '运行当前工作流'}
                            {operation.kind === 'configure' && (
                              <>
                                设置节点{resolveNodeName(operation.nodeId)}
                                <details>
                                  <summary>查看参数</summary>
                                  <div>
                                    {Object.entries(operation.settings)
                                      .filter(([, value]) => value !== undefined)
                                      .map(([key, value]) => formatPlanSetting(key, value))
                                      .join('\n')}
                                  </div>
                                </details>
                              </>
                            )}
                            {'text' in operation && operation.text && (
                              <details>
                                <summary>查看内容</summary>
                                <div>{operation.text}</div>
                              </details>
                            )}
                          </li>
                        ))}
                      </ol>
                      <PanelButton
                        disabled={
                          busy ||
                          (planData.applied &&
                            (planData.textWriteFixed ||
                              !planData.changes.operations.every(({ kind }) => kind === 'update')))
                        }
                        onClick={() => applyPlanById(message.id)}
                      >
                        {planData.applied
                          ? !planData.textWriteFixed &&
                            planData.changes.operations.every(({ kind }) => kind === 'update')
                            ? '重新应用'
                            : '已应用'
                          : planData.changes.operations.some(({ kind }) => kind === 'run')
                            ? '确认并运行'
                            : '应用到画布'}
                      </PanelButton>
                    </AgentPlanCard>
                  );
                })()}
              {message.status === 'pending' &&
                (() => {
                  const activeStream = streamState?.messageId === message.id ? streamState : null;
                  return (
                    <>
                      {activeStream?.text && (
                        <AgentReply>
                          <AgentMarkdown source={activeStream.text} />
                        </AgentReply>
                      )}
                      {activeStream && activeStream.steps.length > 0 ? (
                        <div className="agent-panel__stream-status" role="status" aria-live="polite">
                          <span className="agent-panel__stream-dot" aria-hidden="true" />
                          <span className="agent-panel__stream-label">{activeStream.steps.at(-1)}</span>
                        </div>
                      ) : (
                        <StatusNotice className="ui-status-notice--compact" role="status">
                          弧光正在处理消息…
                        </StatusNotice>
                      )}
                    </>
                  );
                })()}
              {message.status === 'stopped' && <p className="agent-panel__notice">已停止回复。</p>}
              {message.status === 'failed' && (
                <StatusNotice tone="error" className="ui-status-notice--compact" role="alert">
                  {message.error}
                </StatusNotice>
              )}
              {(message.status === 'failed' || message.status === 'stopped') && (
                <PanelButton
                  className="agent-panel__restore"
                  disabled={busy || Boolean(draft || attachments.length)}
                  onClick={() => {
                    setDraft(message.text);
                    setAttachments(message.attachments);
                    composer.current?.focus();
                  }}
                >
                  恢复到输入框
                </PanelButton>
              )}
            </article>
          ))
        )}
        {error && (
          <StatusNotice tone="error" className="ui-status-notice--compact" role="alert">
            {error}
          </StatusNotice>
        )}
        {!models.chat.length && (
          <div className="agent-panel__notice-row">
            <p className="agent-panel__notice">请先在工作室设置中配置对话模型。</p>
            <button
              type="button"
              className="agent-panel__notice-link"
              onClick={() =>
                window.dispatchEvent(new CustomEvent('workflow:open-settings', { detail: { module: 'models' } }))
              }
            >
              前往配置模型
            </button>
          </div>
        )}
      </div>
      <AgentComposer
        onSubmit={(event) => {
          event.preventDefault();
          send();
        }}
        textareaProps={{
          ref: composer,
          placeholder: '说说你的创意，或添加参考文件…',
          value: draft,
          disabled: busy || storageState === 'loading',
          maxLength: 12000,
          rows: 3,
          onChange: (event) => setDraft(event.target.value),
          onKeyDown: (event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              send();
            }
          },
        }}
        leadingContent={
          <>
            {attachments.length > 0 && (
              <ul className="agent-panel__attachments" aria-label="待发送附件">
                {attachments.map((file, index) => {
                  const kind = getAttachmentKind(file);
                  const Icon = kind === 'image' ? Image : kind === 'video' ? VideoCamera : File;
                  return (
                    <li key={index} title={file.name}>
                      <Icon size={15} />
                      <span>{file.name}</span>
                      <button
                        type="button"
                        disabled={busy || storageState === 'loading'}
                        aria-label={`移除 ${file.name}`}
                        onClick={() => {
                          setAttachments((previous) => previous.filter((_, fileIndex) => fileIndex !== index));
                        }}
                      >
                        <X size={13} />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            {includeCanvas && <p className="agent-panel__notice">当前画布已关联 · 点击画布图标可关闭</p>}
          </>
        }
      >
        <div
          className="agent-panel__composer-actions"
          ref={menuRoot}
          role="toolbar"
          aria-label="弧光输入操作"
          onKeyDown={(event) => {
            if (event.key !== 'Escape' || !openMenu) return;
            event.stopPropagation();
            (openMenu === 'models' ? modelTrigger : skillTrigger).current?.focus();
            setOpenMenu(null);
          }}
        >
          <input
            ref={picker}
            type="file"
            multiple
            hidden
            onChange={(event) => {
              const files = Array.from(event.currentTarget.files ?? []);
              if (attachments.length + files.length > 4) {
                setError('每条消息最多添加 4 个参考文件。');
              } else {
                setError('');
                setAttachments((previous) => [...previous, ...files]);
              }
              event.currentTarget.value = '';
            }}
          />
          <FileSourceButton
            className="ui-icon-button ui-icon-button--compact agent-panel__icon-button"
            label="添加附件"
            disabled={busy || storageState === 'loading' || attachments.length >= 4}
            onLocal={() => {
              setOpenMenu(null);
              picker.current?.click();
            }}
            assetLimit={4 - attachments.length}
            assetAction="添加到弧光"
            onAssets={async (assets) => {
              if (attachments.length + assets.length > 4) throw new Error('每条消息最多添加 4 个参考文件。');
              const files = await Promise.all(assets.map(readLibraryFile));
              setAttachments((previous) => [...previous, ...files]);
              setError('');
            }}
          >
            <Paperclip size={18} />
          </FileSourceButton>
          <button
            type="button"
            className="ui-icon-button ui-icon-button--compact agent-panel__icon-button"
            aria-label="引用画布"
            title="引用当前画布、最近运行和可用产物"
            aria-pressed={includeCanvas}
            disabled={busy}
            onClick={() =>
              setWorkspace((current) => ({
                ...current,
                sessions: current.sessions.map((item) =>
                  item.id === session.id ? { ...item, includeCanvas: !includeCanvas } : item,
                ),
              }))
            }
          >
            <Graph size={18} />
          </button>
          <button
            ref={modelTrigger}
            type="button"
            className="ui-icon-button ui-icon-button--compact agent-panel__icon-button"
            aria-label="选择模型"
            title="选择模型"
            aria-expanded={openMenu === 'models'}
            onClick={() => setOpenMenu(openMenu === 'models' ? null : 'models')}
          >
            <Crosshair size={18} />
          </button>
          {activeChatModel && (
            <button
              type="button"
              className="agent-panel__model-pill"
              title={`当前对话模型：${activeChatModel.label}`}
              aria-label={`当前对话模型：${activeChatModel.label}`}
              onClick={() => setOpenMenu(openMenu === 'models' ? null : 'models')}
            >
              {activeChatModel.label}
            </button>
          )}
          <button
            ref={skillTrigger}
            type="button"
            className="ui-icon-button ui-icon-button--compact agent-panel__icon-button"
            aria-label="Skills 清单"
            title="Skills 清单"
            aria-expanded={openMenu === 'skills'}
            onClick={() => setOpenMenu(openMenu === 'skills' ? null : 'skills')}
          >
            <PuzzlePiece size={18} />
          </button>
          {openMenu === 'models' && !hidden && (
            <GlassSurface
              role="region"
              className="menu-surface ui-menu-popover agent-panel__popover"
              aria-label="模型配置"
            >
              {modelOrder.map((kind) => (
                <label key={kind} className="menu-group ui-menu-group agent-panel__model-group">
                  <span className="ui-menu-group-label">{modelKinds[kind]}</span>
                  <span className="ui-menu-group-body">
                    <Select
                      value={selectedModel(kind)?.value ?? ''}
                      disabled={!models[kind].length}
                      onChange={(value) => setModelIds({ ...modelIds, [kind]: value })}
                    >
                      {!models[kind].length && <option value="">暂无已配置模型</option>}
                      {models[kind].map((option) => (
                        <option key={option.value} value={option.value}>
                          {[option.label, option.configName || option.group].filter(Boolean).join(' · ')}
                        </option>
                      ))}
                    </Select>
                  </span>
                </label>
              ))}
            </GlassSurface>
          )}
          {openMenu === 'skills' && !hidden && (
            <GlassSurface
              role="region"
              className="menu-surface ui-menu-popover agent-panel__popover agent-skills-popover"
              aria-label="Skills 清单"
            >
              <header className="agent-skills-header menu-group">
                <div className="agent-skills-heading">
                  <strong>Skills</strong>
                  <span>已启用 {selectedSkills.length}</span>
                </div>
                <label className="agent-panel__skill-auto">
                  <ToggleSwitch
                    checked={autoSkills}
                    onChange={(enabled) => {
                      setAutoSkills(enabled);
                      saveJSON('agent_auto_skills', enabled);
                    }}
                  />
                  <span>按任务自动选用</span>
                </label>
              </header>
              <SkillLibrary
                skills={skills}
                selected={selectedSkills}
                onToggle={(id, enabled) =>
                  setSelectedSkills((current) =>
                    enabled ? [...new Set([...current, id])].slice(0, 12) : current.filter((item) => item !== id),
                  )
                }
                onSave={(skill) => setSkills((current) => current.map((item) => (item.id === skill.id ? skill : item)))}
                onRemove={(id) => {
                  setSkills((current) => current.filter((skill) => skill.id !== id));
                  setSelectedSkills((current) => current.filter((item) => item !== id));
                }}
              />
              <div className="agent-panel__skill-actions agent-skills-footer menu-group">
                <button type="button" onClick={() => skillPicker.current?.click()}>
                  导入技能包
                </button>
                <button
                  type="button"
                  disabled={busy || storageState === 'loading'}
                  onClick={() => {
                    setDraft((previous) =>
                      previous
                        ? `${previous}\n\n帮我把以上需求整理成一个可复用的 Skill。`
                        : '帮我创建一个可复用的 Skill。它需要完成：',
                    );
                    setOpenMenu(null);
                    composer.current?.focus();
                  }}
                >
                  通过对话创建
                </button>
              </div>
              {skillError && <p role="alert">{skillError}</p>}
            </GlassSurface>
          )}
          <input
            type="file"
            accept=".md,.zip"
            hidden
            ref={skillPicker}
            onChange={async (event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = '';
              if (!file) return;
              setSkillError('');
              try {
                const skill = await readSkillPreview(file);
                addSkill(skill);
              } catch (error) {
                setSkillError(error instanceof Error ? error.message : '无法导入技能。');
              }
            }}
          />
          {busy ? (
            <button
              type="button"
              className="agent-panel__send"
              onClick={stop}
              aria-label={generatingId ? '停止等待生成' : '停止回复'}
              title={generatingId ? '停止等待生成' : '停止回复'}
            >
              <Stop size={17} weight="fill" />
            </button>
          ) : (
            <button
              type="submit"
              className="agent-panel__send"
              aria-label="发送消息"
              title="发送消息"
              disabled={!canSend}
            >
              <ArrowUp size={17} weight="bold" />
            </button>
          )}
        </div>
      </AgentComposer>
      {!hidden && mediaPreview && <AgentMediaPreview item={mediaPreview} onClose={() => setMediaPreview(undefined)} />}
      {floating &&
        agentResizeEdges.map((edge) => (
          <div
            key={edge}
            className="agent-panel__resize"
            data-resize-edge={edge}
            aria-hidden="true"
            onPointerDown={(event) => agentWindow.begin(event, edge)}
            onPointerMove={agentWindow.move}
            onPointerUp={agentWindow.end}
            onPointerCancel={agentWindow.end}
            onLostPointerCapture={agentWindow.end}
          />
        ))}
    </PanelSurface>
  );
}
