import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { loadWorkflowImage } from '@/domains/workflow/lib/browserImage';
import { type Marquee, maskSelection } from '../nodeCanvasSelection';
import type { CanvasRect } from '../nodeCanvasTransform';
import {
  createClearedLayerPixels,
  createKeepSelectionLayerPixels,
  createLayer,
  createPixels,
  createResizedActiveLayerPixels,
  describeCanvasSizeLimit,
  exceedsCanvasLimits,
  flattenLayers,
  flipDocumentPixels,
  MASK_LAYER_NAME,
  mergeLayerDown,
  pushSnapshotHistory,
  renderDocument,
  resizeCanvasLayers,
  resizeImageLayers,
  rotateDocument90,
} from './canvasDocument';
import { deserializeCanvasProject, loadCanvasProject, type SerializedCanvasLayer } from './canvasProjectStorage';
import {
  type CanvasDimensions,
  type CanvasLayer,
  type CanvasSnapshot,
  type InitialCanvasLayer,
  SKETCH_DIMENSIONS,
  type SnapshotHistory,
} from './types';

interface UseCanvasDocumentStateOptions {
  src?: string;
  initialLayers?: InitialCanvasLayer[];
  isSketch: boolean;
  selection: Marquee | null;
  setSelection: (selection: Marquee | null) => void;
  setCursorPoint: (point: { x: number; y: number } | null) => void;
  setError: (error: string | ReturnType<typeof describeCanvasSizeLimit>) => void;
  setIsImporting: (importing: boolean) => void;
}

export function useCanvasDocumentState({
  src,
  initialLayers,
  isSketch,
  selection,
  setSelection,
  setCursorPoint,
  setError,
  setIsImporting,
}: UseCanvasDocumentStateOptions) {
  const [loadedImage, setLoadedImage] = useState<HTMLImageElement | null>(null);
  const [history, setHistory] = useState<SnapshotHistory>({ entries: [], index: -1 });
  const [savedSnapshot, setSavedSnapshot] = useState<CanvasSnapshot | null>(null);
  const [restoredLayerCount, setRestoredLayerCount] = useState(0);
  const layerCount = useRef(0);

  const hasInitialLayers = Boolean(initialLayers && initialLayers.length > 0);
  const initialLayersKey = useMemo(
    () =>
      initialLayers && initialLayers.length > 0 ? initialLayers.map((l) => `${l.src}|${l.name ?? ''}`).join('\n') : '',
    [initialLayers],
  );
  const initialLayersRef = useRef(initialLayers);
  initialLayersRef.current = initialLayers;

  const initialDimensions = useMemo(() => {
    if (hasInitialLayers) return null;
    if (isSketch) return SKETCH_DIMENSIONS;
    if (!loadedImage) return null;
    return {
      width: loadedImage.naturalWidth || loadedImage.width,
      height: loadedImage.naturalHeight || loadedImage.height,
    };
  }, [hasInitialLayers, isSketch, loadedImage]);

  const snapshot = history.entries[history.index];
  const dimensions = snapshot ?? initialDimensions;
  const activeLayer = snapshot?.layers.find((layer) => layer.id === snapshot.activeId);
  const isDirty = Boolean(snapshot && snapshot !== savedSnapshot);
  const width = dimensions?.width;
  const height = dimensions?.height;
  const imageDimensions = useMemo(() => (width && height ? { width, height } : null), [width, height]);

  useEffect(() => {
    if (!initialLayersKey) return;
    const items = initialLayersRef.current;
    if (!items || items.length === 0) return;
    let cancelled = false;

    void Promise.allSettled(
      items.map(async (item, index) => {
        const image = await loadWorkflowImage(item.src, { crossOrigin: 'anonymous' });
        return { image, name: item.name?.trim() || `图层 ${index + 1}` };
      }),
    ).then((results) => {
      if (cancelled) return;
      const loaded = results
        .filter(
          (result): result is PromiseFulfilledResult<{ image: HTMLImageElement; name: string }> =>
            result.status === 'fulfilled',
        )
        .map((result) => result.value);

      if (loaded.length === 0) {
        setError('初始图层加载失败，请检查图片链接后重试。');
        return;
      }

      let canvasWidth = 1;
      let canvasHeight = 1;
      for (const { image } of loaded) {
        canvasWidth = Math.max(canvasWidth, image.naturalWidth || image.width);
        canvasHeight = Math.max(canvasHeight, image.naturalHeight || image.height);
      }

      if (exceedsCanvasLimits(canvasWidth, canvasHeight)) {
        setError(describeCanvasSizeLimit(canvasWidth, canvasHeight));
        return;
      }

      const layers: CanvasLayer[] = loaded.map(({ image, name }) => {
        const imgW = Math.max(1, image.naturalWidth || image.width);
        const imgH = Math.max(1, image.naturalHeight || image.height);
        const pixels = createPixels(imgW, imgH);
        pixels.getContext('2d')?.drawImage(image, 0, 0, imgW, imgH);
        const layer = createLayer(name, pixels, false);
        return {
          ...layer,
          x: Math.round((canvasWidth - imgW) / 2),
          y: Math.round((canvasHeight - imgH) / 2),
        };
      });

      const initial: CanvasSnapshot = {
        width: canvasWidth,
        height: canvasHeight,
        layers,
        activeId: layers[layers.length - 1].id,
      };
      layerCount.current = layers.length;
      setError('');
      setHistory({ entries: [initial], index: 0 });
      setSavedSnapshot(initial);
      setSelection(null);
      setRestoredLayerCount(0);
    });

    return () => {
      cancelled = true;
    };
  }, [initialLayersKey, setError, setSelection]);

  useEffect(() => {
    if (hasInitialLayers || src === undefined) return;
    let cancelled = false;

    void loadWorkflowImage(src, { crossOrigin: 'anonymous' })
      .then((image) => {
        if (cancelled) return;
        setLoadedImage(image);
        setError('');
      })
      .catch(() => {
        if (cancelled) return;
        setLoadedImage(null);
        setError('源图加载失败，暂时不能进入画板。请检查图片链接或重新上传后再试。');
      });

    return () => {
      cancelled = true;
    };
  }, [hasInitialLayers, src, setError]);

  useEffect(() => {
    if (!initialDimensions) return;
    const { width: nextWidth, height: nextHeight } = initialDimensions;
    if (exceedsCanvasLimits(nextWidth, nextHeight)) {
      setError(describeCanvasSizeLimit(nextWidth, nextHeight));
      return;
    }

    const initializeDefault = () => {
      const drawing = createLayer('绘制层', createPixels(1, 1));
      const layers = [drawing];
      if (loadedImage) {
        const original = createPixels(nextWidth, nextHeight);
        original.getContext('2d')?.drawImage(loadedImage, 0, 0);
        layers.unshift(createLayer('原图', original, true));
      }
      const initial = { width: nextWidth, height: nextHeight, layers, activeId: drawing.id };
      layerCount.current = 0;
      setHistory({ entries: [initial], index: 0 });
      setSavedSnapshot(initial);
      setSelection(null);
      setRestoredLayerCount(0);
    };

    if (isSketch || !src || !loadedImage) {
      initializeDefault();
      return;
    }

    let cancelled = false;

    const decodeLayerPixels = async (layer: SerializedCanvasLayer): Promise<HTMLCanvasElement> => {
      const image = await loadWorkflowImage(layer.dataUrl);
      const pixels = createPixels(layer.width, layer.height);
      pixels.getContext('2d')?.drawImage(image, 0, 0, layer.width, layer.height);
      return pixels;
    };

    void loadCanvasProject(src)
      .then(async (savedProject) => {
        if (cancelled) return;
        if (
          !savedProject ||
          Math.abs(savedProject.width - nextWidth) > 1 ||
          Math.abs(savedProject.height - nextHeight) > 1
        ) {
          initializeDefault();
          return;
        }
        const restored = await deserializeCanvasProject(savedProject, decodeLayerPixels);
        if (cancelled) return;
        if (!restored || restored.snapshot.layers.length === 0) {
          initializeDefault();
          return;
        }

        const layers = [...restored.snapshot.layers];
        if (restored.backgroundMode === 'white') {
          const bottom = layers[0];
          const hasBase = Boolean(bottom?.locked && (bottom.name === '背景' || bottom.name === '原图'));
          if (!hasBase) {
            const bgCanvas = createPixels(restored.snapshot.width, restored.snapshot.height);
            const bgCtx = bgCanvas.getContext('2d');
            if (bgCtx) {
              bgCtx.fillStyle = '#ffffff';
              bgCtx.fillRect(0, 0, restored.snapshot.width, restored.snapshot.height);
            }
            layers.unshift(createLayer('背景', bgCanvas, true));
          }
        }

        const initial: CanvasSnapshot = {
          width: restored.snapshot.width,
          height: restored.snapshot.height,
          layers,
          activeId: restored.snapshot.activeId,
        };
        layerCount.current = layers.length;
        setHistory({ entries: [initial], index: 0 });
        setSavedSnapshot(initial);
        setSelection(null);
        setRestoredLayerCount(layers.length);
      })
      .catch(() => {
        if (!cancelled) initializeDefault();
      });

    return () => {
      cancelled = true;
    };
  }, [initialDimensions, isSketch, loadedImage, setError, setSelection, src]);

  const commit = useCallback((next: CanvasSnapshot) => {
    setHistory((current) => pushSnapshotHistory(current, next));
  }, []);

  function stepHistory(direction: number) {
    setSelection(null);
    setHistory((current) => {
      const index = current.index + direction;
      return index >= 0 && index < current.entries.length ? { ...current, index } : current;
    });
  }

  function updateLayer(patch: Partial<CanvasLayer>, id = activeLayer?.id) {
    if (!snapshot || !id) return;
    commit({
      ...snapshot,
      layers: snapshot.layers.map((layer) => (layer.id === id ? { ...layer, ...patch } : layer)),
    });
  }

  function addLayer(layer: CanvasLayer) {
    if (!snapshot) return;
    const index = snapshot.layers.findIndex((item) => item.id === snapshot.activeId) + 1;
    const layers = [...snapshot.layers];
    layers.splice(index, 0, layer);
    commit({ ...snapshot, layers, activeId: layer.id });
  }

  function addEmptyLayer() {
    addLayer(createLayer(`图层 ${++layerCount.current}`, createPixels(1, 1)));
  }

  function reorderLayer(direction: number) {
    if (!snapshot || !activeLayer) return;
    const index = snapshot.layers.indexOf(activeLayer);
    const layers = [...snapshot.layers];
    if (!layers[index + direction]) return;
    layers.splice(index, 1);
    layers.splice(index + direction, 0, activeLayer);
    commit({ ...snapshot, layers });
  }

  function deleteLayer() {
    if (!snapshot || !activeLayer || activeLayer.locked || snapshot.layers.length < 2) return;
    const index = snapshot.layers.indexOf(activeLayer);
    const layers = snapshot.layers.filter((layer) => layer.id !== activeLayer.id);
    commit({ ...snapshot, layers, activeId: layers[Math.max(0, index - 1)].id });
  }

  function duplicateLayer() {
    if (!activeLayer) return;
    const marquee = selection;
    if (!marquee) {
      addLayer({ ...activeLayer, id: crypto.randomUUID(), name: `${activeLayer.name}副本`, locked: false });
      return;
    }
    const { x, y, width: marqueeWidth, height: marqueeHeight } = marquee;
    if (exceedsCanvasLimits(marqueeWidth, marqueeHeight)) {
      setError('选区尺寸过大，请缩小选区后再复制。');
      return;
    }
    const pixels = createPixels(marqueeWidth, marqueeHeight);
    const context = pixels.getContext('2d');
    if (context) {
      context.drawImage(activeLayer.pixels, activeLayer.x - x, activeLayer.y - y);
      maskSelection(context, marquee, x, y);
    }
    addLayer({ ...createLayer('选区副本', pixels), x, y, opacity: activeLayer.opacity, blend: activeLayer.blend });
  }

  async function importLayer(file?: File, fromLibrary = false) {
    if (!file) return;
    const url = URL.createObjectURL(file);
    setIsImporting(true);
    setError('');
    try {
      const image = await loadWorkflowImage(url);
      if (exceedsCanvasLimits(image.width, image.height)) {
        const sizeError = describeCanvasSizeLimit(image.width, image.height);
        if (fromLibrary) throw new Error(`${sizeError.message}${sizeError.detail}`);
        setError(sizeError);
        return;
      }
      const pixels = createPixels(image.width, image.height);
      pixels.getContext('2d')?.drawImage(image, 0, 0);
      addLayer(createLayer(file.name, pixels));
    } catch (nextError) {
      if (fromLibrary) throw nextError;
      setError(nextError instanceof Error ? nextError.message : '无法导入图片。');
    } finally {
      URL.revokeObjectURL(url);
      setIsImporting(false);
    }
  }

  function clearLayer() {
    if (!activeLayer || activeLayer.locked || !activeLayer.visible) return;
    updateLayer({ pixels: createClearedLayerPixels(activeLayer, selection) });
  }

  function keepSelectionOnly() {
    if (!activeLayer || !selection || activeLayer.locked || !activeLayer.visible) return;
    updateLayer({ pixels: createKeepSelectionLayerPixels(activeLayer, selection) });
  }

  function flipDocument(axis: 'horizontal' | 'vertical') {
    if (!snapshot) return;
    setError('');
    setSelection(null);
    setCursorPoint(null);
    commit(flipDocumentPixels(snapshot, axis));
  }

  function rotateDocument(direction: 'cw' | 'ccw') {
    if (!snapshot) return;
    setError('');
    setSelection(null);
    setCursorPoint(null);
    commit(rotateDocument90(snapshot, direction));
  }

  function resizeCanvas(nextDimensions: CanvasDimensions, anchorX: number, anchorY: number) {
    if (!snapshot || (snapshot.width === nextDimensions.width && snapshot.height === nextDimensions.height)) return;
    const layers = resizeCanvasLayers(snapshot, nextDimensions, anchorX, anchorY);
    setSelection(null);
    setCursorPoint(null);
    commit({ ...snapshot, ...nextDimensions, layers });
  }

  function resizeImage(nextDimensions: CanvasDimensions) {
    if (!snapshot || (snapshot.width === nextDimensions.width && snapshot.height === nextDimensions.height)) return;
    const result = resizeImageLayers(snapshot, nextDimensions);
    if ('error' in result) {
      setError(result.error);
      return;
    }
    setError('');
    setSelection(null);
    setCursorPoint(null);
    commit({ ...snapshot, ...nextDimensions, layers: result.layers });
  }

  function resizeActiveLayer(nextDimensions: CanvasDimensions, layerBounds: CanvasRect) {
    if (!activeLayer || activeLayer.locked) return;
    setError('');
    updateLayer(createResizedActiveLayerPixels(activeLayer, layerBounds, nextDimensions));
  }

  function cropToSelection() {
    if (!snapshot || !selection) return;
    const x = Math.max(0, selection.x);
    const y = Math.max(0, selection.y);
    const nextWidth = Math.min(snapshot.width, selection.x + selection.width) - x;
    const nextHeight = Math.min(snapshot.height, selection.y + selection.height) - y;
    if (nextWidth <= 0 || nextHeight <= 0) return;
    const layers = snapshot.layers.map((layer) => ({ ...layer, x: layer.x - x, y: layer.y - y }));
    commit({ ...snapshot, width: nextWidth, height: nextHeight, layers });
    setSelection(null);
  }

  function activateLayer(activeId: string, isBusy: boolean) {
    if (!snapshot || snapshot.activeId === activeId || isBusy) return;
    const next = { ...snapshot, activeId };
    setHistory((current) => ({
      ...current,
      entries: current.entries.map((entry, index) => (index === current.index ? next : entry)),
    }));
    if (snapshot === savedSnapshot) setSavedSnapshot(next);
  }

  function dropLayer(draggedId: string, targetId: string, above: boolean, isBusy: boolean) {
    if (!snapshot || !draggedId || targetId === draggedId || isBusy) return;
    const source = snapshot.layers.find((layer) => layer.id === draggedId);
    if (!source) return;
    const layers = snapshot.layers.filter((layer) => layer !== source);
    const index = layers.findIndex((layer) => layer.id === targetId);
    layers.splice(index + Number(above), 0, source);
    if (layers.some((layer, i) => layer !== snapshot.layers[i])) commit({ ...snapshot, layers });
  }

  function mergeDown() {
    if (!snapshot || !activeLayer || snapshot.layers.length < 2) return;
    const merged = mergeLayerDown(snapshot.layers, activeLayer.id);
    if (!merged) {
      setError('当前图层无法向下合并（已位于最底层或合并尺寸超出限制）。');
      return;
    }
    setError('');
    commit({ ...snapshot, layers: merged.layers, activeId: merged.activeId });
  }

  function flattenAllLayers() {
    if (!snapshot || snapshot.layers.length < 2) return;
    setError('');
    commit(flattenLayers(snapshot, isSketch));
  }

  function applyPixelFilterToActiveLayer(transformCanvas: (source: HTMLCanvasElement) => HTMLCanvasElement): boolean {
    if (!snapshot || !activeLayer) return false;
    if (activeLayer.locked) {
      setError('当前图层已锁定，请先解锁图层或选择「应用到合并画面」。');
      return false;
    }
    setError('');
    const nextPixels = transformCanvas(activeLayer.pixels);
    updateLayer({ pixels: nextPixels }, activeLayer.id);
    return true;
  }

  function applyPixelFilterToAllLayers(transformCanvas: (source: HTMLCanvasElement) => HTMLCanvasElement): boolean {
    if (!snapshot) return false;
    setError('');
    const merged = createPixels(snapshot.width, snapshot.height);
    renderDocument(merged, snapshot, isSketch);
    const graded = transformCanvas(merged);
    const nextLayer = createLayer('调色合并图层', graded, false);
    commit({
      ...snapshot,
      layers: [nextLayer],
      activeId: nextLayer.id,
    });
    return true;
  }

  const ensureMaskLayer = useCallback((): string | null => {
    if (!snapshot) return null;
    const existing = snapshot.layers.find((layer) => layer.name === MASK_LAYER_NAME);
    if (existing) {
      const needsUpdate = !existing.visible || existing.locked || snapshot.activeId !== existing.id;
      if (needsUpdate) {
        const nextLayers = snapshot.layers.map((layer) =>
          layer.id === existing.id ? { ...layer, visible: true, locked: false } : layer,
        );
        commit({ ...snapshot, layers: nextLayers, activeId: existing.id });
      }
      return existing.id;
    }
    const maskLayer: CanvasLayer = {
      ...createLayer(MASK_LAYER_NAME, createPixels(1, 1), false),
      opacity: 0.55,
    };
    commit({
      ...snapshot,
      layers: [...snapshot.layers, maskLayer],
      activeId: maskLayer.id,
    });
    return maskLayer.id;
  }, [commit, snapshot]);

  const clearMaskLayer = useCallback(() => {
    if (!snapshot) return;
    const maskLayer = snapshot.layers.find((layer) => layer.name === MASK_LAYER_NAME);
    if (!maskLayer) return;
    commit({
      ...snapshot,
      layers: snapshot.layers.map((layer) =>
        layer.id === maskLayer.id ? { ...layer, pixels: createPixels(1, 1), x: 0, y: 0 } : layer,
      ),
    });
  }, [commit, snapshot]);

  return {
    history,
    snapshot,
    activeLayer,
    imageDimensions,
    isDirty,
    restoredLayerCount,
    setSavedSnapshot,
    commit,
    stepHistory,
    updateLayer,
    addEmptyLayer,
    reorderLayer,
    deleteLayer,
    duplicateLayer,
    importLayer,
    clearLayer,
    keepSelectionOnly,
    flipDocument,
    rotateDocument,
    resizeCanvas,
    resizeImage,
    resizeActiveLayer,
    cropToSelection,
    activateLayer,
    dropLayer,
    mergeDown,
    flattenAllLayers,
    applyPixelFilterToActiveLayer,
    applyPixelFilterToAllLayers,
    ensureMaskLayer,
    clearMaskLayer,
  };
}
