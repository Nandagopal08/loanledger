import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import * as Print from 'expo-print';
import { Alert } from '../utils/alert';
import { fetchFileBytes } from '../api/client';

// Android implementation. The web admin panel uses files.web.ts instead.

const MIME: Record<string, string> = {
  pdf: 'application/pdf',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

/** Download (with auth) into the cache directory and return the local File. */
async function downloadFile(path: string, filename: string, query?: Record<string, string | undefined>): Promise<File> {
  const bytes = await fetchFileBytes(path, query);
  const safe = filename.replace(/[^A-Za-z0-9._-]/g, '_');
  const file = new File(Paths.cache, safe);
  if (file.exists) file.delete();
  file.create();
  file.write(bytes);
  return file;
}

/** Download (with auth) then open the Android share sheet: save to Files, WhatsApp, email, Drive... */
export async function downloadAndShare(path: string, filename: string, query?: Record<string, string | undefined>) {
  try {
    const file = await downloadFile(path, filename, query);
    const ext = filename.split('.').pop() ?? 'pdf';
    if (!(await Sharing.isAvailableAsync())) {
      Alert.alert('Saved', `File saved to ${file.uri}`);
      return;
    }
    await Sharing.shareAsync(file.uri, { mimeType: MIME[ext] ?? 'application/octet-stream', dialogTitle: filename });
  } catch (e) {
    Alert.alert('Download failed', (e as Error).message);
  }
}

/** Download a PDF and send it to the Android print service. */
export async function downloadAndPrint(path: string, filename: string) {
  try {
    const file = await downloadFile(path, filename);
    await Print.printAsync({ uri: file.uri });
  } catch (e) {
    const msg = (e as Error).message ?? '';
    if (!/cancel/i.test(msg)) Alert.alert('Print failed', msg);
  }
}
