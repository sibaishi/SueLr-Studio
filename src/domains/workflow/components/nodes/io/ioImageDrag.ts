import type { IoFileReference } from '@/domains/workflow/lib/ioNodeFiles';

const IO_IMAGE_DRAG_TYPE = 'application/x-suelr-io-image';

export type IoDraggedMediaKind = 'image' | 'video' | 'audio' | 'text';

export type IoImageDrag = { documentId: string; nodeId: string } & (
  | { type: 'own'; file: IoFileReference; kind?: string }
  | { type: 'own-text'; text: string }
  | { type: 'upstream'; src: string; kind?: IoDraggedMediaKind }
);

let activeDrag: IoImageDrag | null = null;

export function startIoImageDrag(transfer: DataTransfer, image: IoImageDrag) {
  activeDrag = image;
  transfer.effectAllowed = image.type === 'own' || image.type === 'own-text' ? 'move' : 'copy';
  transfer.setData(IO_IMAGE_DRAG_TYPE, '1');
}

export function getIoImageDrag(transfer: DataTransfer) {
  return transfer.types.includes(IO_IMAGE_DRAG_TYPE) ? activeDrag : null;
}

export function endIoImageDrag() {
  activeDrag = null;
}
