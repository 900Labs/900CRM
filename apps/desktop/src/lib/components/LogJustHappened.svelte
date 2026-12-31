<script lang="ts">
  /**
   * One-tap log for a visit, WhatsApp ping, or SMS that just happened.
   */

  import { t } from '$lib/i18n';
  import { activityStore } from '$lib/stores/activities';
  import type { Activity, ActivityType } from '$lib/api/activities';

  let {
    contactId = null,
    dealId = null,
    organizationId = null,
    disabled = false,
    children,
    onlogged,
  }: {
    contactId?: string | null;
    dealId?: string | null;
    organizationId?: string | null;
    disabled?: boolean;
    children?: import('svelte').Snippet;
    onlogged?: (activity: Activity) => void;
  } = $props();

  let saving = $state<ActivityType | null>(null);

  const actions: Array<{ type: ActivityType; label: () => string }> = [
    { type: 'visit', label: () => t('activities.logVisit') },
    { type: 'whatsapp', label: () => t('activities.logWhatsapp') },
    { type: 'sms', label: () => t('activities.logSms') },
  ];

  async function log(type: ActivityType) {
    if (disabled || saving !== null) return;

    saving = type;
    const callback = onlogged;
    let activity: Activity;
    try {
      activity = await activityStore.logJustHappened({
        type,
        contactId,
        dealId,
        organizationId,
      });
    } catch {
      // The store reports the save failure to the user.
      return;
    } finally {
      saving = null;
    }
    callback?.(activity);
  }
</script>

<div class="log-now" role="group" aria-label={t('activities.logJustHappened')} data-testid="log-just-happened">
  <span class="log-now-label">{t('activities.logJustHappened')}</span>
  {@render children?.()}
  <div class="log-now-actions" aria-busy={saving !== null}>
    {#each actions as action (action.type)}
      <button
        class="btn btn-secondary btn-xs"
        type="button"
        disabled={disabled || saving !== null}
        onclick={() => void log(action.type)}
      >
        {saving === action.type ? t('common.loading') : action.label()}
      </button>
    {/each}
  </div>
</div>

<style>
  .log-now {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
  }

  .log-now-label {
    font-size: var(--text-xs);
    color: var(--text-secondary);
  }

  .log-now-actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
    max-inline-size: 100%;
  }

  .log-now-actions .btn {
    max-inline-size: 100%;
    white-space: normal;
    text-align: start;
  }
</style>
