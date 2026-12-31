<script lang="ts">
  /**
   * Toast.svelte — Toast notification system for 900CRM.
   *
   * Renders the active toasts from uiStore in a fixed stack at the
   * bottom-end corner. Supports success/error/warning/info variants.
   *
   * Mount once in the root layout.
   */

  import { t } from '$lib/i18n';
  import { uiStore } from '$lib/stores/ui';

  const icons = {
    success: 'M20 6 9 17l-5-5',
    error: 'M6 6l12 12M6 18 18 6',
    warning: 'M12 3 2 21h20L12 3Zm0 6v5m0 3v.1',
    info: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 11v5m0-9v.1',
  };
</script>

<div class="toast-container" aria-live="polite" aria-atomic="false">
  {#each uiStore.toasts as toast (toast.id)}
    <div class="toast {toast.type}" role="status">
      <svg class="toast-icon" width="16" height="16" viewBox="0 0 24 24" fill="none"
        stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d={icons[toast.type]} />
      </svg>
      <bdi class="toast-message">{toast.message}</bdi>
      <button
        class="toast-dismiss icon-btn"
        onclick={() => uiStore.dismissToast(toast.id)}
        aria-label={t('common.close')}
        type="button"
      >
        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
          <path d="M9 3L3 9M3 3l6 6" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
        </svg>
      </button>
    </div>
  {/each}
</div>

<style>
  .toast-icon {
    color: var(--text-tooltip);
    flex-shrink: 0;
  }

  .toast-message {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
    line-height: var(--leading-snug);
  }

  .toast-dismiss {
    color: var(--text-tooltip);
    opacity: 0.7;
    flex-shrink: 0;
    width: 24px;
    height: 24px;
  }

  .toast-dismiss:hover {
    opacity: 1;
    background-color: rgba(255, 255, 255, 0.15);
  }
</style>
