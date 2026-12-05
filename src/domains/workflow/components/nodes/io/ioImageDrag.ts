import type { IoFileReference } from '@/domains/workflow/lib/ioNodeFiles';

const IO_IMAGE_DRAG_TYPE = 'application/x-suelr-io-image';

type IoImageDrag = { documentId: string; nodeId: string } & (
  | { type: 'own'; file: IoFileReference }
  | { type: 'upstream'; src: string }
);

let activeDrag: IoImageDrag | null = null;

export function startIoImageDrag(transfer: DataTransfer, image: IoImageDrag) {
  activeDrag = image;
  transfer.effectAllowed = image.type === 'own' ? 'move' : 'copy';
  transfer.setData(IO_IMAGE_DRAG_TYPE, '1');
}

export function getIoImageDrag(transfer: DataTransfer) {
  return transfer.types.includes(IO_IMAGE_DRAG_TYPE) ? activeDrag : null;
}

export function endIoImageDrag() {
  activeDrag = null;
}
