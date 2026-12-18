import { DownloadSimple, Trash } from '@phosphor-icons/react';
import { useEffect, useState } from 'react';
import { IconButton } from '@/ui/CanvasPrimitives';
import { StatusNotice } from '@/ui/FeedbackPrimitives';
import { Button, Checkbox, TextInput } from '@/ui/FormPrimitives';
import { MediaPlayer } from '@/ui/MediaPlayer';
import type { AssetBatchChange, LibraryAsset } from '../lib/api/assets';
import {
  type AssetDraft,
  assetTypeLabels,
  canBackfill,
  fileSize,
  maxTextAssetSize,
  parseTags,
  validTags,
} from './assetLibraryFields';
import { type GenerationActions, ResultGenerationDetails } from './ResultGenerationDetails';

export function AssetBatchDetails({
  selection,
  supported,
  count,
  disabled,
  onApply,
  onDownload,
  onBackfill,
}: {
  selection: string;
  supported: boolean;
  count: number;
  disabled: boolean;
  onApply: (change: AssetBatchChange) => void;
  onDownload: () => void;
  onBackfill?: () => void;
}) {
  const [editCategory, setEditCategory] = useState(false);
  const [editTags, setEditTags] = useState(false);
  const [category, setCategory] = useState('');
  const [tags, setTags] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  useEffect(() => {
    setConfirmDelete(false);
    if (!selection) {
      setEditCategory(false);
      setEditTags(false);
      setCategory('');
      setTags('');
    }
  }, [selection]);
  const nextTags = parseTags(tags);
  const tagsInvalid = editTags && !validTags(nextTags);

  return (
    <div className="asset-library__details-content asset-library__batch-details">
      <p>本页已选 {count} 项</p>
      {!count && <p className="asset-library__meta">单击勾选素材，按住 Shift 连选。切换筛选或翻页会清空选择。</p>}
      {count > 0 && (
        <div className="asset-library__batch-usage">
          {onBackfill &&
            (supported ? (
              <Button small disabled={disabled} onClick={onBackfill}>
                回填到同一个新 IO
              </Button>
            ) : (
              <p className="asset-library__meta">所选内容含不支持回填的文件或超过 2 MB 的文本。</p>
            ))}
          <Button small variant="secondary" disabled={disabled} onClick={onDownload}>
            下载所选资产
          </Button>
        </div>
      )}
      {count > 0 &&
        (confirmDelete ? (
          <div className="asset-library__delete-confirm" role="group" aria-label="确认批量删除">
            <p>从资产库删除这 {count} 项？原文件和画布引用会保留。</p>
            <div>
              <Button small variant="secondary" disabled={disabled} onClick={() => setConfirmDelete(false)}>
                取消
              </Button>
              <Button small variant="danger" disabled={disabled} onClick={() => onApply({ action: 'remove' })}>
                确认批量删除
              </Button>
            </div>
          </div>
        ) : (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              onApply({
                action: 'edit',
                patch: { ...(editCategory && { category: category.trim() }), ...(editTags && { tags: nextTags }) },
              });
            }}
          >
            <label className="asset-library__batch-option">
              <Checkbox checked={editCategory} disabled={disabled} onChange={setEditCategory} />
              修改分类
            </label>
            {editCategory && (
              <TextInput
                aria-label="批量分类"
                placeholder="新分类，留空清除"
                maxLength={60}
                value={category}
                disabled={disabled}
                onChange={setCategory}
              />
            )}
            <label className="asset-library__batch-option">
              <Checkbox checked={editTags} disabled={disabled} onChange={setEditTags} />
              替换标签
            </label>
            {editTags && (
              <TextInput
                aria-label="批量标签"
                placeholder="逗号分隔，留空清除"
                value={tags}
                disabled={disabled}
                onChange={setTags}
              />
            )}
            {tagsInvalid && (
              <StatusNotice tone="error" role="alert">
                标签最多 20 个，每个最多 40 字符
              </StatusNotice>
            )}
            <Button small type="submit" disabled={disabled || tagsInvalid || (!editCategory && !editTags)}>
              保存批量编辑
            </Button>
            <Button small variant="danger" disabled={disabled} onClick={() => setConfirmDelete(true)}>
              批量删除
            </Button>
          </form>
        ))}
    </div>
  );
}

function TextAssetPreview({ url, size }: { url: string; size: number }) {
  const [content, setContent] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const tooLarge = size > maxTextAssetSize;

  useEffect(() => {
    if (tooLarge) return;
    const controller = new AbortController();

    async function load() {
      try {
        const response = await fetch(url, { signal: controller.signal });
        if (!response.ok) throw new Error('资产文件无法读取');
        const text = await response.text();
        if (!controller.signal.aborted) setContent(text);
      } catch {
        if (!controller.signal.aborted) setError(true);
      }
    }

    void load();
    return () => controller.abort();
  }, [url, tooLarge]);

  if (tooLarge) return <span>文件超过 2 MB，请下载查看</span>;
  if (error) return <span role="alert">无法读取文件，请重新选择资产后重试</span>;
  if (content === null) return <span role="status">正在读取文本…</span>;
  if (content === '') return <span>文件为空</span>;

  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: The scrollable preview needs keyboard focus.
    <pre className="asset-library__preview-text" aria-label="文本预览" role="region" tabIndex={0}>
      {content}
    </pre>
  );
}

export function AssetPreview({
  asset,
  previewTrigger,
  onOpenPreview,
  busy,
}: {
  asset: LibraryAsset;
  previewTrigger: React.Ref<HTMLButtonElement>;
  onOpenPreview: () => void;
  busy: boolean;
}) {
  return (
    <>
      <div className="asset-library__preview">
        {asset.type === 'image' ? (
          <button
            ref={previewTrigger}
            type="button"
            className="asset-library__preview-image"
            aria-label="查看大图"
            title="查看大图"
            disabled={busy}
            onClick={onOpenPreview}
          >
            <img src={asset.url} alt={asset.name} />
          </button>
        ) : asset.type === 'video' ? (
          <MediaPlayer kind="video" src={asset.url} />
        ) : asset.type === 'audio' ? (
          <MediaPlayer kind="audio" src={asset.url} />
        ) : asset.type === 'text' || asset.type === 'data' ? (
          <TextAssetPreview key={asset.url} url={asset.url} size={asset.size} />
        ) : (
          <span>{assetTypeLabels[asset.type]}</span>
        )}
      </div>
      <p className="asset-library__meta">
        {assetTypeLabels[asset.type]} · {fileSize(asset.size)}
        <br />
        {new Date(asset.modifiedAt).toLocaleString()}
        <br />
        <span title={asset.originalName}>原始名称：{asset.originalName}</span>
      </p>
    </>
  );
}

export function AssetDetails({
  asset,
  draft,
  onDraft,
  generationActions,
  onPreviewReference,
  previewTrigger,
  onOpenPreview,
  busy,
  categories,
  onSave,
  onBackfill,
  onBackfillSelected,
  onDelete,
}: {
  asset: LibraryAsset;
  draft?: AssetDraft;
  onDraft: (draft?: AssetDraft) => void;
  generationActions?: GenerationActions;
  onPreviewReference: (src: string) => void;
  previewTrigger: React.Ref<HTMLButtonElement>;
  onOpenPreview: () => void;
  busy: boolean;
  categories: string[];
  onSave: (name: string, category: string, tags: string[]) => Promise<void>;
  onBackfill: () => void;
  onBackfillSelected?: () => void;
  onDelete: () => void;
}) {
  const { name, category, tags } = draft ?? { name: asset.name, category: asset.category, tags: asset.tags.join('，') };
  const [confirm, setConfirm] = useState<'delete' | 'replace'>();
  function edit(patch: Partial<AssetDraft>) {
    const next = { name, category, tags, ...patch };
    const changed = next.name !== asset.name || next.category !== asset.category || next.tags !== asset.tags.join('，');
    onDraft(changed ? next : undefined);
  }
  return (
    <>
      <div className="asset-library__details-content">
        <AssetPreview asset={asset} previewTrigger={previewTrigger} onOpenPreview={onOpenPreview} busy={busy} />
        {asset.generation ? (
          <ResultGenerationDetails
            record={asset.generation}
            {...generationActions}
            onPreviewImage={onPreviewReference}
          />
        ) : (
          asset.source === 'generated' && <p className="asset-library__meta">此历史结果未记录生成信息。</p>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void onSave(name.trim(), category.trim(), parseTags(tags));
          }}
        >
          <label>
            资产名称
            <TextInput
              required
              aria-label="资产名称"
              maxLength={200}
              value={name}
              disabled={busy}
              onChange={(name) => edit({ name })}
            />
          </label>
          <label>
            分类
            <TextInput
              aria-label="编辑分类"
              list="asset-categories"
              maxLength={60}
              placeholder="例如：参考素材"
              value={category}
              disabled={busy}
              onChange={(category) => edit({ category })}
            />
          </label>
          <datalist id="asset-categories">
            {categories.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
          <label>
            标签
            <TextInput
              aria-label="资产标签"
              placeholder="用逗号分隔，最多 20 个"
              value={tags}
              disabled={busy}
              onChange={(tags) => edit({ tags })}
            />
          </label>
          <Button small variant="secondary" type="submit" disabled={busy || !name.trim() || !draft}>
            保存整理信息
          </Button>
          {draft && (
            <Button small variant="secondary" disabled={busy} onClick={() => onDraft()}>
              撤销编辑
            </Button>
          )}
        </form>
      </div>
      <div className="asset-library__detail-actions">
        {onBackfillSelected && !confirm && (
          <Button
            small
            variant="secondary"
            disabled={busy || !canBackfill(asset)}
            onClick={() => setConfirm('replace')}
          >
            替换选中 IO 的内容
          </Button>
        )}
        {confirm ? (
          <div
            className="asset-library__delete-confirm"
            role="group"
            aria-label={confirm === 'delete' ? '确认删除资产' : '确认替换内容'}
          >
            <p>
              {confirm === 'delete'
                ? `从资产库删除「${asset.name}」？原文件和画布引用会保留。`
                : '替换后，选中 IO 原有的文字和附件都将移除。'}
            </p>
            <div>
              <Button small variant="secondary" disabled={busy} onClick={() => setConfirm(undefined)}>
                取消
              </Button>
              <Button
                small
                variant="danger"
                disabled={busy}
                onClick={confirm === 'delete' ? onDelete : onBackfillSelected}
              >
                {confirm === 'delete' ? '确认删除' : '确认替换'}
              </Button>
            </div>
          </div>
        ) : (
          <>
            <Button small disabled={busy || !canBackfill(asset)} onClick={onBackfill} title="在当前视口新建 IO 节点">
              回填画布
            </Button>
            <a
              className="asset-library__download"
              href={asset.url}
              download={asset.originalName}
              title="下载原文件"
              aria-label="下载原文件"
            >
              <DownloadSimple size={17} />
            </a>
            <IconButton
              compact
              label="删除资产"
              tone="danger"
              disabled={busy}
              icon={<Trash size={17} />}
              onClick={() => setConfirm('delete')}
            />
          </>
        )}
      </div>
    </>
  );
}
