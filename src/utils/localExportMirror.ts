import { DEFAULT_UNIVERSE_ID, type UniverseId } from '../types/universe';
import { apiFetch } from '../services/remoteAuth';

let activeExportUniverseId: UniverseId = DEFAULT_UNIVERSE_ID;

export function setActiveExportUniverseId(universeId: UniverseId): void {
  activeExportUniverseId = universeId || DEFAULT_UNIVERSE_ID;
}

export async function mirrorExportToProjectFolder(
  filename: string,
  bytes: ArrayBuffer | Uint8Array,
  universeId?: UniverseId
): Promise<void> {
  try {
    const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < view.length; i += chunkSize) {
      binary += String.fromCharCode(...view.subarray(i, i + chunkSize));
    }
    const base64 = btoa(binary);
    await apiFetch('/api/export/save-local', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        universeId: universeId || activeExportUniverseId,
        filename,
        base64,
      }),
    });
  } catch {
    // Never block browser download if local mirror fails
  }
}
