import { Alert } from '../utils/alert';
import { fetchFileBytes } from '../api/client';

// Web admin panel implementation (Metro picks this over files.ts on web).

const MIME: Record<string, string> = {
  pdf: 'application/pdf',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

async function blobUrl(path: string, filename: string, query?: Record<string, string | undefined>) {
  const bytes = await fetchFileBytes(path, query);
  const ext = filename.split('.').pop() ?? 'pdf';
  return URL.createObjectURL(new Blob([bytes as BlobPart], { type: MIME[ext] ?? 'application/octet-stream' }));
}

/** Download (with auth) and save it through the browser's normal download. */
export async function downloadAndShare(path: string, filename: string, query?: Record<string, string | undefined>) {
  try {
    const url = await blobUrl(path, filename, query);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename.replace(/[^A-Za-z0-9._-]/g, '_');
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (e) {
    Alert.alert('Download failed', (e as Error).message);
  }
}

/** Open the PDF in a new tab, where the browser's print button is available. */
export async function downloadAndPrint(path: string, filename: string) {
  // Open the tab synchronously (inside the click) so popup blockers allow it.
  const tab = window.open('', '_blank');
  try {
    const url = await blobUrl(path, filename);
    if (tab) tab.location.href = url;
    else window.location.assign(url);
    setTimeout(() => URL.revokeObjectURL(url), 5 * 60_000);
  } catch (e) {
    tab?.close();
    Alert.alert('Print failed', (e as Error).message);
  }
}
