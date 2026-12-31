<script lang="ts">
  import { onDestroy } from 'svelte';
  import { t } from '$lib/i18n';
  import Modal from './Modal.svelte';

  // Render names as literal text, including percent signs, on every platform.
  let pending = $state<{ message: string; resolve: (answer: boolean) => void } | null>(null);

  export function ask(message: string): Promise<boolean> {
    if (pending) return Promise.resolve(false);
    // The action can disable its own button while awaiting the answer.
    const opener = document.activeElement;
    const route = location.hash;
    return new Promise<boolean>((resolve) => {
      pending = {
        message,
        resolve(answer) {
          resolve(answer);
          if (!answer && opener instanceof HTMLElement) {
            requestAnimationFrame(() => {
              if (opener.isConnected && location.hash === route && document.activeElement === document.body) {
                opener.focus({ preventScroll: true });
              }
            });
          }
        },
      };
    });
  }

  function answer(confirmed: boolean) {
    const current = pending;
    pending = null;
    current?.resolve(confirmed);
  }

  function cancel() {
    answer(false);
  }

  onDestroy(cancel);
</script>

<svelte:window onhashchange={cancel} />

{#if pending}
  <Modal open={true} title={t('common.confirm')} size="sm" onclose={cancel}>
    <p>{pending.message}</p>
    {#snippet footer()}
      <button class="btn btn-secondary" type="button" onclick={cancel}>{t('common.cancel')}</button>
      <button class="btn btn-danger" type="button" onclick={() => answer(true)}>{t('common.confirm')}</button>
    {/snippet}
  </Modal>
{/if}

<style>
  p {
    margin: 0;
    overflow-wrap: anywhere;
    white-space: pre-wrap;
  }
</style>
