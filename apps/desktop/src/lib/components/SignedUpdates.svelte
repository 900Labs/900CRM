<script module lang="ts">
  import type { TranslationKeys } from '$lib/i18n';

  type RequestPhase = 'checking' | 'downloading' | 'verifying' | 'discarding';

  const requestStatus: Record<RequestPhase, TranslationKeys> = {
    checking: 'updates.checking',
    downloading: 'updates.downloading',
    verifying: 'updates.verifying',
    discarding: 'updates.discarding',
  };
  const installStatus = {
    installing: 'updates.installing',
    failed: 'updates.installFailed',
    restarting: 'updates.restarting',
    restartFailed: 'updates.restartFailed',
  } satisfies Record<string, TranslationKeys>;

  // Keep the request locked until native work settles, even if Settings unmounts.
  let request = $state<RequestPhase | null>(null);
</script>

<script lang="ts">
  import { check, type Update } from '@tauri-apps/plugin-updater';
  import { onDestroy } from 'svelte';
  import { t } from '$lib/i18n';
  import {
    closeUpdate,
    installSignedUpdate,
    restartSignedUpdate,
    signedUpdateInstallation,
  } from '$lib/stores/signedUpdateInstall.svelte';

  let pending = $state.raw<Update | null>(null);
  let downloaded = $state(false);
  let result = $state<TranslationKeys | null>(null);
  let checkButton: HTMLButtonElement;
  let disposed = false;
  const adviceId = $props.id();

  const installation = $derived(signedUpdateInstallation.phase);
  const checkBlocked = $derived(
    request !== null || pending !== null || (installation !== 'idle' && installation !== 'failed')
  );
  const status = $derived(
    request ? requestStatus[request] : installation === 'idle' ? result : installStatus[installation]
  );

  async function checkForUpdates() {
    if (checkBlocked) return;

    signedUpdateInstallation.phase = 'idle';
    result = null;
    if (navigator.onLine === false) {
      result = 'updates.offline';
      return;
    }

    request = 'checking';
    try {
      const update = await check({ timeout: 15_000 });
      if (disposed) {
        if (update) await closeUpdate(update);
        return;
      }

      pending = update;
      if (!update) result = 'updates.upToDate';
    } catch {
      if (!disposed) result = 'updates.checkFailed';
    } finally {
      request = null;
    }
  }

  function discardUpdate() {
    const update = pending;
    if (!update) return;
    pending = null;
    downloaded = false;
    result = null;
    if (request === 'downloading' || request === 'verifying') {
      request = 'discarding';
    } else {
      void closeUpdate(update);
    }
  }

  async function downloadUpdate() {
    if (request || downloaded || !pending) return;
    if (navigator.onLine === false) {
      result = 'updates.offline';
      return;
    }

    const update = pending;
    request = 'downloading';
    result = null;
    checkButton.focus();
    try {
      await update.download(({ event }) => {
        if (event === 'Finished' && request === 'downloading') request = 'verifying';
      }, { timeout: 30 * 60_000 });
      if (pending === update) downloaded = true;
    } catch {
      if (pending === update) result = 'updates.downloadFailed';
    } finally {
      // download() attaches the bytes resource only after it verifies the signature.
      if (pending !== update) await closeUpdate(update);
      request = null;
    }
  }

  function installUpdate() {
    if (request || installation !== 'idle' || !pending || !downloaded) return;

    const update = pending;
    checkButton.focus();
    pending = null;
    downloaded = false;
    void installSignedUpdate(update);
  }

  onDestroy(() => {
    disposed = true;
    discardUpdate();
  });
</script>

<div class="signed-updates">
  <button
    type="button"
    class="btn btn-secondary btn-sm"
    aria-disabled={checkBlocked || undefined}
    bind:this={checkButton}
    onclick={checkForUpdates}
  >
    {t('updates.check')}
  </button>
  <div class="update-status" role="status">
    {#if pending}
      <p>{t(downloaded ? 'updates.ready' : 'updates.available')} <bdi dir="ltr">{pending.version}</bdi></p>
    {/if}
    {#if status}
      <p>{t(status)}</p>
    {/if}
  </div>
  {#if pending}
    {#if downloaded}
      <p id={adviceId} class="update-advice">{t('updates.advice')}</p>
    {/if}
    <div class="update-actions">
      <button type="button" class="btn btn-secondary btn-sm" onclick={() => {
        checkButton.focus();
        discardUpdate();
      }}>
        {t('common.cancel')}
      </button>
      {#if downloaded}
        <button
          type="button"
          class="btn btn-primary btn-sm"
          aria-describedby={adviceId}
          onclick={installUpdate}
        >
          {t('updates.install')}
        </button>
      {:else if !request}
        <button type="button" class="btn btn-primary btn-sm" onclick={downloadUpdate}>
          {t('updates.download')}
        </button>
      {/if}
    </div>
  {:else if installation === 'restartFailed'}
    <button
      type="button"
      class="btn btn-primary btn-sm restart-action"
      onclick={() => {
        checkButton.focus();
        void restartSignedUpdate();
      }}
    >
      {t('updates.restart')}
    </button>
  {/if}
</div>

<style>
  .signed-updates {
    display: grid;
    justify-items: start;
    min-width: 0;
  }

  .update-status:not(:empty),
  .update-advice,
  .update-actions,
  .restart-action {
    margin-block-start: var(--space-2);
  }

  .update-status,
  .update-advice {
    color: var(--text-secondary);
    font-size: var(--text-xs);
    line-height: 1.5;
    margin-block-end: 0;
    overflow-wrap: anywhere;
  }

  .update-status p {
    margin: 0;
  }

  .update-actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }

  .signed-updates .btn {
    max-width: 100%;
    min-height: 26px;
    height: auto;
    line-height: 1.25;
    text-align: start;
    white-space: normal;
  }
</style>
