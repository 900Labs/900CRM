<script lang="ts">
  import { onDestroy } from 'svelte';
  import { t } from '$lib/i18n';
  import { previewInbox, sendMail, type InboxHeader, type SendMailRequest } from '$lib/api/mail';
  import { settingsStore } from '$lib/stores/settings';
  import Modal from './Modal.svelte';

  let { disabled = false }: { disabled?: boolean } = $props();
  let imapLogin = $state('');
  let imapPassword = $state('');
  let smtpLogin = $state('');
  let smtpPassword = $state('');
  let recipient = $state('');
  let subject = $state('');
  let body = $state('');
  let pending = $state.raw<SendMailRequest | null>(null);
  let busy = $state(false);
  let inbox = $state.raw<InboxHeader[] | null>(null);
  let inboxStatus = $state('');
  let sendStatus = $state('');
  let alive = true;

  const enabled = $derived(!disabled && settingsStore.emailIntegrationEnabled && !busy);
  const imapReady = $derived(enabled && !!settingsStore.imapHost.trim() && settingsStore.imapPort === 993);
  const smtpReady = $derived(enabled && !!settingsStore.smtpHost.trim() && settingsStore.smtpPort === 465 && !!settingsStore.smtpFrom.trim());

  onDestroy(() => {
    alive = false;
    imapLogin = '';
    imapPassword = '';
    smtpLogin = '';
    smtpPassword = '';
    pending = null;
  });

  async function loadInbox() {
    if (!imapReady || !imapLogin.trim() || !imapPassword) return;
    const request = {
      login: imapLogin.trim(), app_password: imapPassword,
      expected_host: settingsStore.imapHost.trim(), expected_port: settingsStore.imapPort,
    };
    imapLogin = '';
    imapPassword = '';
    inbox = null;
    inboxStatus = '';
    busy = true;
    try {
      const headers = await previewInbox(request);
      if (alive) inbox = headers;
    } catch {
      if (alive) inboxStatus = t('mailActions.inboxError');
    } finally {
      request.app_password = '';
      if (alive) busy = false;
    }
  }

  function reviewSend() {
    if (!smtpReady || !smtpLogin.trim() || !smtpPassword || !recipient.trim() || !subject.trim() || !body.trim()) return;
    pending = {
      login: smtpLogin.trim(), app_password: smtpPassword,
      expected_host: settingsStore.smtpHost.trim(), expected_port: settingsStore.smtpPort,
      expected_from: settingsStore.smtpFrom.trim(), recipient: recipient.trim(), subject, body,
    };
    smtpLogin = '';
    smtpPassword = '';
    sendStatus = '';
  }

  function cancelSend() {
    if (pending) pending.app_password = '';
    pending = null;
    smtpPassword = '';
  }

  async function confirmSend() {
    if (!pending || !smtpReady) { cancelSend(); return; }
    const request = pending;
    pending = null;
    busy = true;
    try {
      await sendMail(request);
      if (alive) {
        sendStatus = t('mailActions.sendAccepted');
        recipient = '';
        subject = '';
        body = '';
      }
    } catch (error) {
      if (alive) sendStatus = t(error === 'smtp_delivery_uncertain' ? 'mailActions.sendUncertain' : 'mailActions.sendError');
    } finally {
      request.app_password = '';
      if (alive) busy = false;
    }
  }
</script>

<section class="mail-actions" aria-labelledby="mail-actions-heading">
  <h3 id="mail-actions-heading">{t('mailActions.title')}</h3>
  <p>{t('mailActions.intro')}</p>
  {#if disabled}<p role="status">{t('mailActions.saveFirst')}</p>{/if}
  <div class="mail-grid">
    <section aria-labelledby="mail-inbox-heading">
      <h4 id="mail-inbox-heading">{t('mailActions.inbox')}</h4>
      <p>{t('mailActions.inboxHint')}</p>
      {#if !imapReady && !busy}<p>{t('mailActions.imapSetup')}</p>{/if}
      <label for="mail-imap-login">{t('mailActions.login')}</label>
      <input id="mail-imap-login" class="input" dir="ltr" autocomplete="off" spellcheck="false" bind:value={imapLogin} disabled={!imapReady} />
      <label for="mail-imap-password">{t('mailActions.appPassword')}</label>
      <input id="mail-imap-password" class="input" dir="ltr" type="password" autocomplete="new-password" bind:value={imapPassword} disabled={!imapReady} />
      <button class="btn btn-secondary" type="button" onclick={loadInbox} disabled={!imapReady || !imapLogin.trim() || !imapPassword}>{t('mailActions.loadInbox')}</button>
      {#if inboxStatus}<p role="alert">{inboxStatus}</p>{/if}
      {#if inbox !== null}
        {#if inbox.length === 0}<p role="status">{t('mailActions.emptyInbox')}</p>
        {:else}
          <ul aria-label={t('mailActions.inbox')}>
            {#each inbox as header, index (index)}
              <li><bdi>{header.from}</bdi> · <bdi>{header.subject}</bdi> · <bdi>{header.date}</bdi></li>
            {/each}
          </ul>
        {/if}
      {/if}
    </section>
    <section aria-labelledby="mail-send-heading">
      <h4 id="mail-send-heading">{t('mailActions.send')}</h4>
      <p>{t('mailActions.sendHint')}</p>
      {#if !smtpReady && !busy}<p>{t('mailActions.smtpSetup')}</p>{/if}
      <label for="mail-smtp-login">{t('mailActions.login')}</label>
      <input id="mail-smtp-login" class="input" dir="ltr" autocomplete="off" spellcheck="false" bind:value={smtpLogin} disabled={!smtpReady} />
      <label for="mail-smtp-password">{t('mailActions.appPassword')}</label>
      <input id="mail-smtp-password" class="input" dir="ltr" type="password" autocomplete="new-password" bind:value={smtpPassword} disabled={!smtpReady} />
      <label for="mail-recipient">{t('mailActions.recipient')}</label>
      <input id="mail-recipient" class="input" dir="ltr" type="email" autocomplete="off" bind:value={recipient} disabled={!smtpReady} />
      <label for="mail-subject">{t('mailActions.subject')}</label>
      <input id="mail-subject" class="input" bind:value={subject} disabled={!smtpReady} />
      <label for="mail-body">{t('mailActions.message')}</label>
      <textarea id="mail-body" class="input" rows="5" bind:value={body} disabled={!smtpReady}></textarea>
      <button class="btn btn-primary" type="button" onclick={reviewSend} disabled={!smtpReady || !smtpLogin.trim() || !smtpPassword || !recipient.trim() || !subject.trim() || !body.trim()}>{t('mailActions.review')}</button>
      {#if sendStatus}<p role="status">{sendStatus}</p>{/if}
    </section>
  </div>
</section>

{#if pending}
  <Modal open={true} title={t('mailActions.confirmTitle')} onclose={cancelSend}>
    <p>{t('mailActions.confirmHint')}</p>
    <dl class="mail-review">
      <dt>{t('mailActions.server')}</dt><dd dir="ltr">{pending.expected_host}:{pending.expected_port}</dd>
      <dt>{t('mailActions.from')}</dt><dd dir="auto">{pending.expected_from}</dd>
      <dt>{t('mailActions.recipient')}</dt><dd dir="auto">{pending.recipient}</dd>
      <dt>{t('mailActions.subject')}</dt><dd dir="auto">{pending.subject}</dd>
      <dt>{t('mailActions.message')}</dt><dd class="mail-message" dir="auto">{pending.body}</dd>
    </dl>
    {#snippet footer()}
      <button class="btn btn-secondary" type="button" onclick={cancelSend}>{t('common.cancel')}</button>
      <button class="btn btn-primary" type="button" onclick={confirmSend} disabled={!smtpReady}>{t('mailActions.confirmSend')}</button>
    {/snippet}
  </Modal>
{/if}

<style>
  .mail-actions { margin-block-start: var(--space-4); }
  .mail-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 18rem), 1fr)); gap: var(--space-5); }
  .mail-grid section { display: flex; flex-direction: column; gap: var(--space-2); min-width: 0; }
  .mail-grid p, .mail-actions p { color: var(--text-secondary); }
  .mail-grid li, .mail-review dd { overflow-wrap: anywhere; }
  .mail-review { display: grid; gap: var(--space-1); }
  .mail-review dt { font-weight: 600; }
  .mail-review dd { margin: 0 0 var(--space-2); }
  .mail-message { white-space: pre-wrap; }
</style>
