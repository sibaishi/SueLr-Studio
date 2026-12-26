import {
  applyClippingOverlay,
  applyColorGradingToImageData,
  applyReferenceColorTransfer,
  type ColorGradingParams,
  type ColorTransferStats,
  computeHistogram,
  type HistogramData,
} from './colorGrading';
import { applyCubeLutToImageData, type CubeLutState } from './cubeLut';

export interface ColorGradingWorkerRequest {
  jobId: number;
  width: number;
  height: number;
  isPreview: boolean;
  pixels: ArrayBuffer;
  params: ColorGradingParams;
  hasGrading: boolean;
  refTransfer: {
    targetStats: ColorTransferStats;
    sourceStats: ColorTransferStats;
    strength: number;
  } | null;
  cubeLut: {
    lut: CubeLutState['lut'];
    strength: number;
  } | null;
  showClipHigh: boolean;
  showClipLow: boolean;
}

export interface ColorGradingWorkerResponse {
  jobId: number;
  width: number;
  height: number;
  isPreview: boolean;
  pixels: ArrayBuffer;
  histogram: HistogramData;
}

if (typeof self !== 'undefined' && typeof self.postMessage === 'function') {
  self.onmessage = (event: MessageEvent<ColorGradingWorkerRequest>) => {
    const request = event.data;
    const working = new Uint8ClampedArray(request.pixels);

    if (request.refTransfer && request.refTransfer.strength > 0) {
      applyReferenceColorTransfer(
        working,
        request.refTransfer.targetStats,
        request.refTransfer.sourceStats,
        request.refTransfer.strength,
      );
    }
    if (request.cubeLut && request.cubeLut.strength > 0) {
      applyCubeLutToImageData(working, request.cubeLut.lut, request.cubeLut.strength);
    }
    if (request.hasGrading) {
      applyColorGradingToImageData(working, request.params, {
        width: request.width,
        height: request.height,
      });
    }

    const histogram = computeHistogram(working);
    if (request.showClipHigh || request.showClipLow) {
      applyClippingOverlay(working, request.showClipHigh, request.showClipLow);
    }

    const response: ColorGradingWorkerResponse = {
      jobId: request.jobId,
      width: request.width,
      height: request.height,
      isPreview: request.isPreview,
      pixels: working.buffer,
      histogram,
    };
    self.postMessage(response, { transfer: [working.buffer] });
  };
}
