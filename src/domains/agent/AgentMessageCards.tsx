import { CaretRight, MagnifyingGlassPlus } from '@phosphor-icons/react';
import { MediaPlayer } from '@/ui/MediaPlayer';
import { PanelButton } from '@/ui/PanelPrimitives';
import type { AgentPreview } from './AgentMediaPreview';
import { AgentPlanCard } from './AgentPresentation';
import { type DraftMessage, formatPlanSetting } from './agentPanelModel';

export function AgentGenerationCard({
  message,
  busy,
  generatingId,
  onGenerate,
  onPreviewMedia,
}: {
  message: DraftMessage;
  busy: boolean;
  generatingId?: string | null;
  onGenerate: (message: DraftMessage) => void;
  onPreviewMedia: (item: AgentPreview) => void;
}) {
  const generation = message.generation;
  if (!generation) return null;

  return (
    <AgentPlanCard className="agent-panel__generation" aria-label="生成方案">
      <h3>{generation.plan.kind === 'image' ? '直接生成图像' : '直接生成视频'}</h3>
      <p className="agent-panel__generation-meta">
        {generation.model.label} · {generation.plan.ratio ?? '自动比例'}
        {generation.plan.kind === 'image'
          ? ` · ${generation.plan.count ?? 1} 张`
          : ` · ${generation.plan.duration ?? 5} 秒`}
      </p>
      <details>
        <summary>
          <CaretRight size={12} aria-hidden="true" />
          提示词
        </summary>
        <div>{generation.plan.prompt}</div>
      </details>
      {generation.result ? (
        <div className="agent-panel__generation-media">
          {(() => {
            const generationResult = generation.result;
            return generationResult.urls.map((url, index) => {
              const kind = generationResult.kind;
              const name = `生成${kind === 'image' ? '图像' : '视频'} ${index + 1}`;
              const open = () => onPreviewMedia({ kind, name, source: url });
              return (
                // biome-ignore lint/a11y/noStaticElementInteractions: Double-click is a pointer shortcut; the card also has a keyboard-accessible preview button.
                <div className="agent-panel__generation-item" key={index} onDoubleClick={open}>
                  {kind === 'image' ? <img src={url} alt={name} /> : <MediaPlayer kind="video" src={url} />}
                  <div className="agent-panel__generation-item-actions">
                    <button
                      type="button"
                      className="agent-backfill-trigger"
                      title={`将 ${name} 添加到画布`}
                      aria-label={`添加到画布：${name}`}
                      onClick={(event) => {
                        event.stopPropagation();
                        window.dispatchEvent(
                          new CustomEvent('workflow:backfill-media', {
                            detail: { url, kind, name },
                          }),
                        );
                      }}
                    >
                      添加到画布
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
        <PanelButton disabled={busy} onClick={() => onGenerate(message)}>
          {generatingId === message.id ? '生成中…' : '确认生成'}
        </PanelButton>
      )}
    </AgentPlanCard>
  );
}

export function AgentCanvasPlanCard({
  message,
  liveNodeLabels,
  busy,
  onApplyPlan,
}: {
  message: DraftMessage;
  liveNodeLabels: Map<string, string>;
  busy: boolean;
  onApplyPlan: (messageId: string) => void;
}) {
  const planData = message.plan;
  if (!planData) return null;

  const { operations } = planData.changes;
  const runsWorkflow = operations.some(({ kind }) => kind === 'run');
  const clearsCanvas = operations.some(({ kind }) => kind === 'clear');
  const removedNodes = operations.filter(({ kind }) => kind === 'remove').length;
  const destructiveEffect = clearsCanvas
    ? '将清空画布上的全部节点和连线'
    : removedNodes > 0
      ? `将删除方案中列出的 ${removedNodes} 个节点`
      : '';

  const refLabels = new Map<string, string>();
  for (const op of planData.changes.operations) {
    if (op.kind === 'add' && op.ref && op.label) refLabels.set(op.ref, op.label);
  }
  const resolveNodeName = (nodeId: string) => {
    const label = refLabels.get(nodeId) || liveNodeLabels.get(nodeId) || message.canvas?.nodeLabels?.[nodeId];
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
      {!planData.applied && destructiveEffect && (
        <p>
          {destructiveEffect}
          {runsWorkflow ? '，然后运行工作流。' : '。'}
        </p>
      )}
      <PanelButton
        disabled={
          busy ||
          (planData.applied &&
            (planData.textWriteFixed || !planData.changes.operations.every(({ kind }) => kind === 'update')))
        }
        onClick={() => onApplyPlan(message.id)}
      >
        {planData.applied
          ? !planData.textWriteFixed && planData.changes.operations.every(({ kind }) => kind === 'update')
            ? '重新应用'
            : '已应用'
          : runsWorkflow
            ? '应用并运行'
            : '应用到画布'}
      </PanelButton>
    </AgentPlanCard>
  );
}
