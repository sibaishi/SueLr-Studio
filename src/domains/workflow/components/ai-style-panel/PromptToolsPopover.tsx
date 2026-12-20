import { ArrowCounterClockwise, GitFork, Sparkle, SpinnerGap } from '@phosphor-icons/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  generatePromptVariations,
  optimizePrompt,
  type PromptOptimizeAction,
} from '@/domains/workflow/lib/api/extensions';
import { expandVariationsToCanvas } from '@/domains/workflow/lib/nodeExtensionActions';
import { MenuGroup, MenuItem } from '@/ui/MenuPrimitives';
import { PromptLibraryPopover } from '../PromptLibraryPopover';
import { StylePanelPopoverButton } from '../WorkflowStylePanelShell';
import { PROMPT_OPTIMIZE_ACTIONS } from './constants';

export function PromptToolsPopover({
  nodeId,
  currentMode,
  activePromptField,
  activePromptText,
  open,
  onToggle,
  onClose,
  onSetData,
}: {
  nodeId: string;
  currentMode: string;
  activePromptField: 'prompt' | 'systemPrompt';
  activePromptText: string;
  open: boolean;
  onToggle: () => void;
  onClose: () => void;
  onSetData: (patch: Record<string, unknown>) => void;
}) {
  const [optimizingAction, setOptimizingAction] = useState<PromptOptimizeAction | null>(null);
  const [optimizeError, setOptimizeError] = useState<string | null>(null);
  const [promptToolTab, setPromptToolTab] = useState<'optimize' | 'library'>('optimize');
  const [variations, setVariations] = useState<Array<{ title: string; prompt: string }>>([]);
  const [generatingVariations, setGeneratingVariations] = useState(false);
  const [variationError, setVariationError] = useState<string | null>(null);
  const [previousPromptSnapshot, setPreviousPromptSnapshot] = useState<{
    field: 'prompt' | 'systemPrompt';
    value: string;
  } | null>(null);

  const optimizeAbortRef = useRef<AbortController | null>(null);
  const variationRequestSeqRef = useRef(0);
  const activeNodeIdRef = useRef(nodeId);
  activeNodeIdRef.current = nodeId;

  useEffect(() => {
    optimizeAbortRef.current?.abort();
    optimizeAbortRef.current = null;
    variationRequestSeqRef.current += 1;
    setOptimizingAction(null);
    setOptimizeError(null);
    setPromptToolTab('optimize');
    setVariations([]);
    setGeneratingVariations(false);
    setVariationError(null);
    setPreviousPromptSnapshot(null);
  }, [nodeId]);

  useEffect(
    () => () => {
      optimizeAbortRef.current?.abort();
    },
    [],
  );

  const handleOptimizePrompt = useCallback(
    async (action: PromptOptimizeAction) => {
      if (optimizingAction) return;
      const trimmedPrompt = activePromptText.trim();
      if (!trimmedPrompt) {
        setOptimizeError(activePromptField === 'systemPrompt' ? '请先输入系统提示词内容' : '请先输入提示词内容');
        return;
      }

      const targetMode: 'image' | 'video' | 'chat' =
        currentMode === 'image' ? 'image' : currentMode === 'video' ? 'video' : 'chat';

      optimizeAbortRef.current?.abort();
      const controller = new AbortController();
      optimizeAbortRef.current = controller;

      setOptimizingAction(action);
      setOptimizeError(null);
      try {
        const result = await optimizePrompt(
          {
            prompt: trimmedPrompt,
            action,
            targetMode,
          },
          controller.signal,
        );
        if (controller.signal.aborted || activeNodeIdRef.current !== nodeId) return;
        const optimized = result?.prompt?.trim();
        if (!optimized) {
          setOptimizeError('优化结果为空，请重试');
          return;
        }
        setPreviousPromptSnapshot({ field: activePromptField, value: activePromptText });
        onSetData({ [activePromptField]: optimized });
        onClose();
      } catch (err) {
        if (controller.signal.aborted) return;
        setOptimizeError(err instanceof Error && err.message ? err.message : '提示词优化失败，请检查对话模型配置');
      } finally {
        if (optimizeAbortRef.current === controller) {
          optimizeAbortRef.current = null;
          setOptimizingAction(null);
        }
      }
    },
    [activePromptField, activePromptText, currentMode, nodeId, onClose, onSetData, optimizingAction],
  );

  const handleUndoOptimize = useCallback(() => {
    if (!previousPromptSnapshot) return;
    onSetData({ [previousPromptSnapshot.field]: previousPromptSnapshot.value });
    setPreviousPromptSnapshot(null);
    setOptimizeError(null);
    onClose();
  }, [onClose, onSetData, previousPromptSnapshot]);

  const handleGenerateVariations = useCallback(async () => {
    if (generatingVariations || optimizingAction) return;
    const trimmedPrompt = activePromptText.trim();
    if (!trimmedPrompt) {
      setVariationError(activePromptField === 'systemPrompt' ? '请先输入系统提示词内容' : '请先输入提示词内容');
      return;
    }

    const requestSeq = variationRequestSeqRef.current + 1;
    variationRequestSeqRef.current = requestSeq;
    const targetMode: 'image' | 'video' | 'chat' =
      currentMode === 'image' ? 'image' : currentMode === 'video' ? 'video' : 'chat';

    setGeneratingVariations(true);
    setVariationError(null);
    try {
      const result = await generatePromptVariations({
        prompt: trimmedPrompt,
        targetMode,
        count: 4,
      });
      if (variationRequestSeqRef.current !== requestSeq || activeNodeIdRef.current !== nodeId) return;
      const list = Array.isArray(result?.variations) ? result.variations.filter((item) => item?.prompt?.trim()) : [];
      if (list.length === 0) {
        setVariations([]);
        setVariationError('未生成可用变体，请调整提示词后重试');
        return;
      }
      setVariations(list);
    } catch (err) {
      if (variationRequestSeqRef.current !== requestSeq) return;
      setVariationError(err instanceof Error && err.message ? err.message : '提示词裂变失败，请稍后重试');
    } finally {
      if (variationRequestSeqRef.current === requestSeq) {
        setGeneratingVariations(false);
      }
    }
  }, [activePromptField, activePromptText, currentMode, generatingVariations, nodeId, optimizingAction]);

  const handleApplyVariation = useCallback(
    (variationPrompt: string) => {
      setPreviousPromptSnapshot({ field: activePromptField, value: activePromptText });
      onSetData({ [activePromptField]: variationPrompt });
      onClose();
    },
    [activePromptField, activePromptText, onClose, onSetData],
  );

  const handleExpandVariations = useCallback(() => {
    if (variations.length === 0) return;
    expandVariationsToCanvas(nodeId, variations);
    onClose();
  }, [nodeId, onClose, variations]);

  const promptToolBusy = Boolean(optimizingAction) || generatingVariations;

  return (
    <StylePanelPopoverButton
      icon={promptToolBusy ? <SpinnerGap size={15} className="style-panel-spin" /> : <Sparkle size={15} />}
      label="优化"
      title={
        optimizingAction
          ? '正在优化提示词…'
          : generatingVariations
            ? '正在生成 4 路提示词变体…'
            : '智能提示词与风格词库'
      }
      open={open}
      onToggle={() => {
        setOptimizeError(null);
        setVariationError(null);
        onToggle();
      }}
    >
      <div className="style-panel-popover-tools">
        <div className="style-panel-popover-tabs" role="tablist" aria-label="提示词工具切换">
          <button
            type="button"
            role="tab"
            className="style-panel-popover-tab"
            aria-selected={promptToolTab === 'optimize'}
            onClick={(event) => {
              event.stopPropagation();
              setPromptToolTab('optimize');
            }}
          >
            智能优化
          </button>
          <button
            type="button"
            role="tab"
            className="style-panel-popover-tab"
            aria-selected={promptToolTab === 'library'}
            onClick={(event) => {
              event.stopPropagation();
              setPromptToolTab('library');
            }}
          >
            风格词库
          </button>
        </div>

        {promptToolTab === 'optimize' ? (
          <MenuGroup label="一键优化提示词">
            <div className="style-panel-optimizer-list">
              {PROMPT_OPTIMIZE_ACTIONS.map(({ action, label, hint }) => (
                <MenuItem
                  key={action}
                  disabled={promptToolBusy}
                  aria-busy={optimizingAction === action || undefined}
                  onClick={() => void handleOptimizePrompt(action)}
                >
                  <span>{label}</span>
                  <span className="style-panel-optimizer-hint">{optimizingAction === action ? '处理中…' : hint}</span>
                </MenuItem>
              ))}
              {previousPromptSnapshot && (
                <>
                  <div className="style-panel-optimizer-divider" role="separator" />
                  <MenuItem disabled={promptToolBusy} onClick={handleUndoOptimize}>
                    <span>撤销优化</span>
                    <ArrowCounterClockwise size={14} aria-hidden="true" />
                  </MenuItem>
                </>
              )}
              <div className="style-panel-optimizer-divider" role="separator" />
              <MenuItem
                className="style-panel-variation-trigger"
                disabled={promptToolBusy}
                aria-busy={generatingVariations || undefined}
                onClick={(event) => {
                  event.stopPropagation();
                  void handleGenerateVariations();
                }}
              >
                <span className="style-panel-variation-trigger__label">
                  {generatingVariations ? (
                    <SpinnerGap size={14} className="style-panel-spin" aria-hidden="true" />
                  ) : (
                    <GitFork size={14} aria-hidden="true" />
                  )}
                  <span>提示词裂变 (4路)</span>
                </span>
                <span className="style-panel-optimizer-hint">{generatingVariations ? '裂变中…' : '4 个创意方向'}</span>
              </MenuItem>
            </div>
            {optimizeError && (
              <p className="style-panel-inline-feedback" data-tone="error" role="alert">
                {optimizeError}
              </p>
            )}
            {variationError && (
              <p className="style-panel-inline-feedback" data-tone="error" role="alert">
                {variationError}
              </p>
            )}
            {variations.length > 0 && (
              <div className="style-panel-variation-results">
                <div className="style-panel-variation-list">
                  {variations.map((item, idx) => (
                    <div key={`${item.title}-${idx}`} className="style-panel-variation-card">
                      <div className="style-panel-variation-card__head">
                        <span className="style-panel-variation-card__title">{item.title || `方向 ${idx + 1}`}</span>
                        <button
                          type="button"
                          className="style-panel-variation-fill-btn"
                          onClick={(event) => {
                            event.stopPropagation();
                            handleApplyVariation(item.prompt);
                          }}
                        >
                          填入
                        </button>
                      </div>
                      <p className="style-panel-variation-card__prompt">{item.prompt}</p>
                    </div>
                  ))}
                </div>
                <button
                  type="button"
                  className="style-panel-primary-btn style-panel-variation-expand-btn"
                  onClick={(event) => {
                    event.stopPropagation();
                    handleExpandVariations();
                  }}
                >
                  <GitFork size={14} aria-hidden="true" />
                  <span>展开为 {variations.length} 个画布分支节点</span>
                </button>
              </div>
            )}
          </MenuGroup>
        ) : (
          <PromptLibraryPopover
            prompt={activePromptText}
            mode={currentMode}
            onChangePrompt={(nextPrompt) => onSetData({ [activePromptField]: nextPrompt })}
          />
        )}
      </div>
    </StylePanelPopoverButton>
  );
}
