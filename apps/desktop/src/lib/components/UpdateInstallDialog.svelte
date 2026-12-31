<script lang="ts">
  import { onDestroy } from 'svelte';
  import { t } from '$lib/i18n';
  import { signedUpdateInstallation } from '$lib/stores/signedUpdateInstall.svelte';

  let dialog = $state<HTMLDialogElement>();
  const titleId = $props.id();
  const installing = $derived(signedUpdateInstallation.phase === 'installing');
  const busy = $derived(installing || signedUpdateInstallation.phase === 'restarting');

  $effect(() => {
    if (!dialog) return;
    try {
      if (busy && !dialog.open) dialog.showModal();
      if (!busy && dialog.open) dialog.close();
      signedUpdateInstallation.modalOpen = dialog.open;
    } catch {
      signedUpdateInstallation.modalOpen = false;
    }
  });

  onDestroy(() => {
    signedUpdateInstallation.modalOpen = false;
  });
</script>

<dialog
  bind:this={dialog}
  aria-modal={busy ? 'true' : undefined}
  aria-labelledby={titleId}
  oncancel={(event) => event.preventDefault()}
>
  <div role="status">
    <h2 id={titleId}>{t(installing ? 'updates.installing' : 'updates.restarting')}</h2>
  </div>
</dialog>

<style>
  dialog {
    max-width: min(420px, calc(100vw - 2rem));
    background: var(--surface-modal);
    color: var(--text-primary);
    border: var(--border-width) solid var(--border-default);
    border-radius: var(--radius-lg);
    padding: var(--space-6);
  }

  dialog::backdrop {
    background: var(--surface-overlay);
  }

  h2 {
    margin: 0;
    font-size: var(--text-md);
    font-weight: var(--weight-semibold);
  }
</style>
