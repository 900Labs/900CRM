import { relaunch } from '@tauri-apps/plugin-process';
import type { Update } from '@tauri-apps/plugin-updater';
import { tick } from 'svelte';

type InstallPhase = 'idle' | 'installing' | 'failed' | 'restarting' | 'restartFailed';

export const signedUpdateInstallation = $state<{ phase: InstallPhase; modalOpen: boolean }>({
  phase: 'idle',
  modalOpen: false,
});

export function closeUpdate(update: Update) {
  return update.close().catch(() => undefined);
}

export async function restartSignedUpdate() {
  const { phase } = signedUpdateInstallation;
  if (phase !== 'installing' && phase !== 'restartFailed') return;

  signedUpdateInstallation.phase = 'restarting';
  await tick();
  if (!signedUpdateInstallation.modalOpen) {
    signedUpdateInstallation.phase = 'restartFailed';
    return;
  }

  try {
    await relaunch();
  } catch {
    signedUpdateInstallation.phase = 'restartFailed';
  }
}

export async function installSignedUpdate(update: Update) {
  signedUpdateInstallation.phase = 'installing';
  // Open the app-shell dialog before invoking the installer.
  await tick();
  const installed = signedUpdateInstallation.modalOpen
    && await update.install().then(() => true, () => false);
  await closeUpdate(update);

  if (installed) {
    // Windows exits into its installer. An in-place install that returns needs a relaunch.
    await restartSignedUpdate();
  } else {
    signedUpdateInstallation.phase = 'failed';
  }
}
