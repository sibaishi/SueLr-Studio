import { BookOpen, CaretDown } from '@phosphor-icons/react';
import { MenuGroup } from '@/ui/MenuPrimitives';
import { StoryBiblePopover } from '../StoryBiblePopover';
import { BATCH_SEPARATOR_OPTIONS } from './constants';

export function OrchestrationControls({
  withTopDivider,
  batchMode,
  batchSeparator,
  hasBatchSeparator,
  storyBibleIds,
  storyBibleExpanded,
  onToggleStoryBible,
  onChangeStoryBible,
  onSetData,
}: {
  withTopDivider: boolean;
  batchMode: boolean;
  batchSeparator: string;
  hasBatchSeparator: boolean;
  storyBibleIds: string[];
  storyBibleExpanded: boolean;
  onToggleStoryBible: () => void;
  onChangeStoryBible: (nextIds: string[], formattedContext: string) => void;
  onSetData: (patch: Record<string, unknown>) => void;
}) {
  return (
    <div className={withTopDivider ? 'style-panel-task-section' : 'style-panel-orchestration-stack'}>
      <MenuGroup label="批量与设定一致性">
        <div className="style-panel-orchestration-group">
          <button
            type="button"
            className="style-panel-inline-toggle"
            aria-pressed={batchMode}
            onClick={(event) => {
              event.stopPropagation();
              onSetData({
                batchMode: !batchMode,
                ...(!batchMode && !hasBatchSeparator ? { batchSeparator: 'auto' } : {}),
              });
            }}
          >
            <span className="story-bible-section__title">
              <span>批量列表迭代（Batch）</span>
            </span>
            <span className="story-bible-section__meta">
              <span className={batchMode ? 'story-bible-count-badge' : 'style-panel-state-off'}>
                {batchMode ? '已开启' : '关闭'}
              </span>
            </span>
          </button>
          {batchMode && (
            <div className="style-panel-batch-config">
              <div className="style-panel-batch-pills" role="group" aria-label="批量拆分方式">
                {BATCH_SEPARATOR_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    className="style-panel-batch-pill"
                    aria-pressed={batchSeparator === option.value}
                    onClick={(event) => {
                      event.stopPropagation();
                      onSetData({ batchSeparator: option.value });
                    }}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
              <p className="ai-parameter-note">多行提示词或 CSV 行将自动拆分为批量任务依次执行。</p>
            </div>
          )}

          <div className="story-bible-section">
            <button
              type="button"
              className="story-bible-section__trigger"
              aria-expanded={storyBibleExpanded}
              onClick={(event) => {
                event.stopPropagation();
                onToggleStoryBible();
              }}
            >
              <span className="story-bible-section__title">
                <BookOpen size={13} aria-hidden="true" />
                <span>角色与世界观设定卡</span>
              </span>
              <span className="story-bible-section__meta">
                {storyBibleIds.length > 0 && (
                  <span className="story-bible-count-badge">已绑 {storyBibleIds.length}</span>
                )}
                <CaretDown
                  size={12}
                  aria-hidden="true"
                  className={storyBibleExpanded ? 'story-bible-section__caret is-open' : 'story-bible-section__caret'}
                />
              </span>
            </button>
            {storyBibleExpanded && (
              <StoryBiblePopover selectedIds={storyBibleIds} onChangeSelection={onChangeStoryBible} />
            )}
          </div>
        </div>
      </MenuGroup>
    </div>
  );
}
