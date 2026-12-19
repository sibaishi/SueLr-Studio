import { DownloadSimple, Trash } from '@phosphor-icons/react';
import { useEffect, useState } from 'react';
import { toSafeHref } from '@/shared/runtime';
import { IconButton } from '@/ui/CanvasPrimitives';
import { StatusNotice } from '@/ui/FeedbackPrimitives';
import { Button, Checkbox, Select, TextInput } from '@/ui/FormPrimitives';
import type { AssetBatchChange, LibraryAsset } from '../lib/api/assets';
import { AssetImage, AssetMedia } from './AssetLibraryPreview';
import { type AssetDraft, assetTypeLabels, canBackfill, fileSize, parseTags, validTags } from './assetLibraryFields';
import { type GenerationActions, ResultGenerationDetails } from './ResultGenerationDetails';

export function AssetBatchDetails({
  selection,
  supported,
  count,
  disabled,
  onApply,
  onDownload,
  onBackfill,
  onBackfillSelected,
}: {
  selection: string;
  supported: boolean;
  count: number;
  disabled: boolean;
  onApply: (change: AssetBatchChange) => void;
  onDownload: () => void;
  onBackfill?: () => void;
  onBackfillSelected?: () => void;
}) {
  const [editCategory, setEditCategory] = useState(false);
  const [editTags, setEditTags] = useState(false);
  const [tagMode, setTagMode] = useState<'replace' | 'append'>('replace');
  const [category, setCategory] = useState('');
  const [tags, setTags] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  useEffect(() => {
    setConfirmDelete(false);
    if (!selection) {
      setEditCategory(false);
      setEditTags(false);
      setTagMode('replace');
      setCategory('');
      setTags('');
    }
  }, [selection]);
  const nextTags = parseTags(tags);
  const tagsInvalid = editTags && !validTags(nextTags);
  const emptyAppend = editTags && tagMode === 'append' && !nextTags.length;

  return (
    <div className="asset-library__details-content asset-library__batch-details">
      <p>本页已选 {count} 项</p>
      {!count && <p className="asset-library__meta">单击勾选素材，按住 Shift 连选。切换筛选或翻页会清空选择。</p>}
      {count > 0 && (
        <div className="asset-library__batch-usage">
          {(onBackfill || onBackfillSelected) &&
            (supported ? (
              <>
                {onBackfillSelected && (
                  <Button
                    small
                    disabled={disabled}
                    onClick={onBackfillSelected}
                    title="追加所选素材到当前选中的 IO 节点"
                  >
                    回填到当前 IO
                  </Button>
                )}
                {onBackfill && (
                  <Button
                    small
                    variant={onBackfillSelected ? 'secondary' : undefined}
                    disabled={disabled}
                    onClick={onBackfill}
                  >
                    回填到同一个新 IO
                  </Button>
                )}
              </>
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
              if (disabled || tagsInvalid || emptyAppend || (!editCategory && !editTags)) return;
              const categoryPatch = editCategory ? { category: category.trim() } : {};
              const patch = !editTags
                ? categoryPatch
                : tagMode === 'append'
                  ? { ...categoryPatch, appendTags: nextTags }
                  : { ...categoryPatch, tags: nextTags };
              onApply({ action: 'edit', patch });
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
              修改标签
            </label>
            {editTags && (
              <>
                <Select
                  aria-label="标签批量操作"
                  value={tagMode}
                  disabled={disabled}
                  onChange={(value) => setTagMode(value === 'append' ? 'append' : 'replace')}
                >
                  <option value="replace">替换标签</option>
                  <option value="append">追加标签</option>
                </Select>
                <TextInput
                  aria-label="批量标签"
                  placeholder={tagMode === 'append' ? '输入要追加的标签，逗号分隔' : '逗号分隔，留空清除'}
                  value={tags}
                  disabled={disabled}
                  onChange={setTags}
                />
              </>
            )}
            {tagsInvalid && (
              <StatusNotice tone="error" role="alert">
                标签最多 20 个，每个最多 40 字符
              </StatusNotice>
            )}
            <Button
              small
              type="submit"
              disabled={disabled || tagsInvalid || emptyAppend || (!editCategory && !editTags)}
            >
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
            <AssetImage key={asset.url} asset={asset} />
          </button>
        ) : (
          <AssetMedia key={asset.url} asset={asset} />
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
              新建 IO
            </Button>
            {toSafeHref(asset.url) && (
              <a
                className="asset-library__download"
                href={toSafeHref(asset.url)}
                download={asset.originalName}
                title="下载原文件"
                aria-label="下载原文件"
              >
                <DownloadSimple size={17} />
              </a>
            )}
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
