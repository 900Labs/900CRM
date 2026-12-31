<script lang="ts">
  import { tick } from 'svelte';
  import { isLocaleReady, t } from '$lib/i18n';
  import type { ProtectionStatus, UnlockCredentials } from '$lib/api/protection';
  import BrandMark from './BrandMark.svelte';

  let { status, pending, failure, onretry, onunlock }: {
    status: ProtectionStatus | null;
    pending: boolean;
    failure: string | null;
    onretry: () => void;
    onunlock: (credentials: UnlockCredentials) => Promise<void>;
  } = $props();

  let appLockCode = $state('');
  let passphrase = $state('');
  let passphraseInput = $state<HTMLInputElement>();
  let codeInput = $state<HTMLInputElement>();

  function focusFirstCredential() {
    (passphraseInput ?? codeInput)?.focus();
  }

  $effect(focusFirstCredential);

  async function submitUnlock(event: SubmitEvent) {
    event.preventDefault();
    if (pending || status?.locked !== true) return;

    const credentials = {
      passphrase: status.workspace_encrypted ? passphrase : undefined,
      app_lock_code: status.app_lock_enabled ? appLockCode : undefined,
    };
    passphrase = '';
    appLockCode = '';
    await onunlock(credentials);
    await tick();
    focusFirstCredential();
  }
</script>

<main class="workspace-gate" data-testid="workspace-gate" aria-busy={pending}>
  {#if isLocaleReady()}
    <div class="card gate-card">
      <BrandMark size={40} />
      {#if status?.locked}
        <h1>{t('protection.lockedTitle')}</h1>
        <p>{t('protection.lockedHelp')}</p>
        <form class="unlock-form" onsubmit={submitUnlock} autocomplete="off">
          {#if status.workspace_encrypted}
            <label for="unlock-workspace-passphrase">{t('protection.workspacePassphrase')}</label>
            <input id="unlock-workspace-passphrase" class="input" type="password"
              autocomplete="current-password" required disabled={pending}
              bind:this={passphraseInput} bind:value={passphrase} />
          {/if}
          {#if status.app_lock_enabled}
            <label for="unlock-app-lock-code">{t('protection.appLockCode')}</label>
            <input id="unlock-app-lock-code" class="input" type="password"
              autocomplete="off" required disabled={pending}
              bind:this={codeInput} bind:value={appLockCode} />
          {/if}
          {#if failure}
            <p class="gate-error" role="alert">{t(failure)}</p>
          {/if}
          <button type="submit" class="btn btn-primary" data-testid="unlock-workspace" disabled={pending}>
            {pending ? t('common.loading') : t('protection.unlock')}
          </button>
        </form>
      {:else if failure && !pending}
        <p class="gate-error" role="alert">{t(failure)}</p>
        <button type="button" class="btn btn-secondary" onclick={onretry}>
          {t('protection.retryStatus')}
        </button>
      {:else}
        <p role="status">{t('protection.checking')}</p>
      {/if}
    </div>
  {/if}
</main>

<style>
  .workspace-gate {
    display: grid;
    min-height: 100dvh;
    box-sizing: border-box;
    place-items: center;
    padding: var(--space-4);
    overflow: auto;
  }

  .gate-card {
    display: grid;
    gap: var(--space-3);
    width: min(100%, 28rem);
    box-sizing: border-box;
    padding: var(--space-6);
  }

  .gate-card h1 {
    font-size: var(--text-2xl);
  }

  .gate-card p { color: var(--text-secondary); }

  .unlock-form {
    display: grid;
    gap: var(--space-2);
  }

  .unlock-form button { margin-block-start: var(--space-2); }

  .gate-card .gate-error { color: var(--health-danger-fg); }
</style>
