<script lang="ts">
  import { tick } from 'svelte';
  import { t } from '$lib/i18n';
  import { disableAppLock, enableAppLock, enableWorkspaceEncryption, protectionErrorMessage } from '$lib/api/protection';
  import { getWorkspaceProtection } from '$lib/stores/workspaceProtection';

  const protection = getWorkspaceProtection();
  const actions = {
    encrypt: {
      label: 'protection.enableEncryption',
      credential: 'protection.workspacePassphrase',
      confirmation: 'protection.confirmPassphrase',
      min: 12,
      hint: 'protection.passphraseLength',
      run: enableWorkspaceEncryption,
      result: 'protection.encryptionEnabled',
    },
    enableLock: {
      label: 'protection.enableAppLock',
      credential: 'protection.appLockCode',
      confirmation: 'protection.confirmCode',
      min: 8,
      hint: 'protection.codeLength',
      run: enableAppLock,
      result: 'protection.appLockEnabled',
    },
    disableLock: {
      label: 'protection.disableAppLock',
      credential: 'protection.appLockCode',
      confirmation: null,
      min: 1,
      hint: null,
      run: disableAppLock,
      result: 'protection.appLockDisabled',
    },
  };
  type Action = keyof typeof actions;

  let action = $state<Action | null>(null);
  let credential = $state('');
  let confirmation = $state('');
  let pending = $state(false);
  let error = $state<string | null>(null);
  let result = $state<string | null>(null);
  let credentialInput = $state<HTMLInputElement>();
  let encryptionControl = $state<HTMLButtonElement>();
  let encryptionStatus = $state<HTMLSpanElement>();
  let appLockControl = $state<HTMLButtonElement>();
  const config = $derived(action ? actions[action] : null);

  async function begin(next: Action) {
    if (pending) return;
    action = next;
    credential = '';
    confirmation = '';
    error = null;
    result = null;
    await tick();
    credentialInput?.focus();
  }

  async function closeForm() {
    const finished = action;
    action = null;
    credential = '';
    confirmation = '';
    error = null;
    await tick();
    const control = finished === 'encrypt' ? encryptionControl ?? encryptionStatus : appLockControl;
    control?.focus();
  }

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (pending || !config) return;
    if (Array.from(credential).length < config.min) {
      error = config.hint;
      return;
    }
    if (config.confirmation && credential !== confirmation) {
      error = 'protection.credentialsMismatch';
      return;
    }

    pending = true;
    error = null;
    const operation = config;
    const secret = credential;
    credential = '';
    confirmation = '';
    try {
      protection.updateStatus(await operation.run(secret));
      result = operation.result;
    } catch (reason) {
      error = protectionErrorMessage(reason) ?? 'protection.operationFailed';
    } finally {
      pending = false;
    }
    if (error) {
      await tick();
      credentialInput?.focus();
    } else {
      await closeForm();
    }
  }
</script>

<section class="card" aria-labelledby="workspace-protection-heading">
  <div class="card-header">
    <h2 id="workspace-protection-heading">{t('protection.title')}</h2>
  </div>
  <div class="card-body protection-body">
    <div class="protection-row">
      <div>
        <h3>{t('protection.workspaceEncryption')}</h3>
        <p>{t('protection.workspaceEncryptionHelp')}</p>
      </div>
      <div class="protection-actions">
        <span class="protection-state" tabindex="-1" bind:this={encryptionStatus}>
          {t(protection.status?.workspace_encrypted ? 'protection.enabled' : 'protection.disabled')}
        </span>
        {#if !protection.status?.workspace_encrypted}
          <button type="button" class="btn btn-secondary btn-sm" disabled={pending} bind:this={encryptionControl}
            onclick={() => begin('encrypt')}>
            {t('protection.enableEncryption')}
          </button>
        {/if}
      </div>
    </div>
    <div class="protection-row">
      <div>
        <h3>{t('protection.appLock')}</h3>
        <p>{t('protection.appLockHelp')}</p>
      </div>
      <div class="protection-actions">
        <span class="protection-state">
          {t(protection.status?.app_lock_enabled ? 'protection.enabled' : 'protection.disabled')}
        </span>
        <button type="button" class="btn btn-secondary btn-sm" disabled={pending} bind:this={appLockControl}
          onclick={() => begin(protection.status?.app_lock_enabled ? 'disableLock' : 'enableLock')}>
          {t(protection.status?.app_lock_enabled ? 'protection.disableAppLock' : 'protection.enableAppLock')}
        </button>
      </div>
    </div>
    {#if config}
      <form class="protection-form" aria-label={t(config.label)} onsubmit={submit} autocomplete="off">
        <label for="protection-credential">{t(config.credential)}</label>
        <input id="protection-credential" class="input" type="password"
          autocomplete={config.confirmation ? 'new-password' : 'current-password'}
          required minlength={config.min} disabled={pending}
          aria-describedby={config.hint ? 'protection-credential-hint' : undefined}
          bind:this={credentialInput} bind:value={credential} />
        {#if config.hint}
          <p id="protection-credential-hint">{t(config.hint)}</p>
        {/if}
        {#if config.confirmation}
          <label for="protection-confirmation">{t(config.confirmation)}</label>
          <input id="protection-confirmation" class="input" type="password"
            autocomplete="new-password" required disabled={pending} bind:value={confirmation} />
        {/if}
        {#if error}
          <p role="alert" class="protection-error">{t(error)}</p>
        {/if}
        <div class="protection-actions">
          <button type="submit" class="btn btn-primary btn-sm" disabled={pending}>
            {pending ? t('common.loading') : t(config.label)}
          </button>
          <button type="button" class="btn btn-secondary btn-sm" disabled={pending} onclick={closeForm}>
            {t('common.cancel')}
          </button>
        </div>
      </form>
    {/if}
    {#if result}
      <p role="status">{t(result)}</p>
    {/if}
  </div>
</section>

<style>
  h2 { font-size: var(--text-sm); }
  h3 { font-size: var(--text-sm); }
  p { color: var(--text-secondary); font-size: var(--text-sm); }

  .protection-body, .protection-form {
    display: grid;
    gap: var(--space-3);
  }

  .protection-row {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: var(--space-3);
  }

  .protection-row > div:first-child {
    flex: 1 1 16rem;
  }

  .protection-actions {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--space-2);
  }

  .protection-state {
    color: var(--text-secondary);
    font-size: var(--text-xs);
  }

  .protection-form {
    max-width: 24rem;
  }

  .protection-error { color: var(--health-danger-fg); }
</style>
