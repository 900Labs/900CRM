<script lang="ts">
  import {
    applyFolderMerge,
    exportFolderMerge,
    listFolderMergeFiles,
    previewFolderMerge,
    type FolderMergeChoice,
    type FolderMergeExport,
    type FolderMergeFile,
    type FolderMergePreview,
    type FolderMergeResolution,
    type FolderMergeResult,
  } from '$lib/api/folderMerge';
  import { pickLocalFile, type LocalFileGrant } from '$lib/api/localFile';
  import { getLocale, t, type TranslationKeys } from '$lib/i18n';
  import { tick } from 'svelte';
  import { SvelteMap } from 'svelte/reactivity';
  import Modal from './Modal.svelte';

  let { onMerged }: { onMerged: () => Promise<void> } = $props();

  type Action = 'pick' | 'export' | 'list' | 'preview' | 'apply' | 'reload';

  const sectionId = $props.id();
  const conflictsPerPage = 12;
  let grant = $state<LocalFileGrant | null>(null);
  let files = $state<FolderMergeFile[]>([]);
  let fileName = $state('');
  let filesLoaded = $state(false);
  let allowUnencrypted = $state(false);
  let busy = $state<Action | null>(null);
  let error = $state<TranslationKeys | null>(null);
  let reloadFailed = $state(false);
  let exported = $state<FolderMergeExport | null>(null);
  let applied = $state<FolderMergeResult | null>(null);
  let preview = $state<FolderMergePreview | null>(null);
  let folderButton = $state<HTMLButtonElement>();
  let previewButton = $state<HTMLButtonElement>();
  let previewHeading = $state<HTMLHeadingElement>();
  let appliedMessage = $state<HTMLParagraphElement>();
  let confirming = $state(false);
  let conflictPage = $state(0);
  const choices = new SvelteMap<string, FolderMergeChoice>();

  const incomingCount = $derived([...choices.values()].filter((choice) => choice === 'incoming').length);
  const conflictCount = $derived(preview?.conflicts.length ?? 0);
  const allResolved = $derived(choices.size === conflictCount);
  const hasChanges = $derived(preview !== null && (preview.new_count > 0 || conflictCount > 0));
  const firstConflict = $derived(conflictPage * conflictsPerPage);
  const lastConflict = $derived(Math.min(conflictCount, firstConflict + conflictsPerPage));
  const visibleConflicts = $derived(preview?.conflicts.slice(firstConflict, lastConflict) ?? []);

  const errors = {
    pick: 'folderMerge.pickError',
    export: 'folderMerge.exportError',
    list: 'folderMerge.listError',
    preview: 'folderMerge.previewError',
    apply: 'folderMerge.applyError',
  } satisfies Record<Exclude<Action, 'reload'>, TranslationKeys>;

  const fieldLabels: Partial<Record<string, TranslationKeys>> = {
    activity_id: 'folderMerge.fields.activityId',
    activity_type: 'activities.type',
    address: 'contacts.address',
    address_line1: 'organizations.addressLine1',
    address_line2: 'organizations.addressLine2',
    body: 'folderMerge.fields.noteBody',
    city: 'organizations.city',
    color: 'folderMerge.fields.color',
    completed: 'activities.completed',
    contact_id: 'organizations.contactId',
    contact_type: 'contacts.type',
    content: 'folderMerge.fields.noteContent',
    country: 'organizations.country',
    currency: 'settings.currency',
    deal_id: 'folderMerge.fields.dealId',
    description: 'common.description',
    due_date: 'activities.dueDate',
    email: 'common.email',
    entity_id: 'folderMerge.fields.linkedRecordId',
    entity_type: 'folderMerge.fields.linkedRecordType',
    expected_close: 'deals.expectedClose',
    first_name: 'contacts.firstName',
    last_name: 'contacts.lastName',
    lifecycle: 'contacts.lifecycle',
    name: 'common.name',
    notes: 'common.notes',
    org_id: 'folderMerge.fields.organizationContactId',
    org_name: 'folderMerge.fields.organizationName',
    organization_id: 'folderMerge.fields.organizationId',
    owner: 'common.owner',
    phone: 'common.phone',
    postal_code: 'organizations.postalCode',
    probability: 'deals.probability',
    quote: 'folderMerge.fields.quoteDetails',
    region: 'organizations.region',
    role: 'folderMerge.fields.role',
    source: 'folderMerge.fields.source',
    stage: 'deals.stage',
    tag_id: 'folderMerge.fields.tagId',
    title: 'common.title',
    value: 'common.value',
    website: 'organizations.website',
    whatsapp: 'activities.whatsapp',
  };

  function fieldLabel(name: string) {
    const key = Object.hasOwn(fieldLabels, name) ? fieldLabels[name] : undefined;
    if (key) return t(key);
    return name.charAt(0).toUpperCase() + name.slice(1).replaceAll('_', ' ');
  }

  function displayValue(field: string, value: string | null) {
    if (value === null) return t('folderMerge.emptyValue');
    if (value === '') return t('folderMerge.blankValue');
    if (field === 'completed' && (value === '0' || value === '1')) {
      return t(value === '1' ? 'common.yes' : 'common.no');
    }
    if (field === 'quote') {
      try {
        return JSON.stringify(JSON.parse(value), null, 2);
      } catch {
        return value;
      }
    }
    return value;
  }

  function displayDate(value: string) {
    const date = new Date(value);
    return Number.isNaN(date.getTime())
      ? value
      : new Intl.DateTimeFormat(getLocale(), { dateStyle: 'medium', timeStyle: 'short' }).format(date);
  }

  function clearPreview() {
    preview = null;
    choices.clear();
    confirming = false;
    conflictPage = 0;
  }

  async function moveConflictPage(direction: -1 | 1) {
    conflictPage += direction;
    await tick();
    previewHeading?.focus();
  }

  function reportError(action: Exclude<Action, 'reload'>, cause: unknown) {
    const detail = cause instanceof Error ? cause.message : typeof cause === 'string' ? cause : '';
    const code = detail.replace(/^Invalid input: /, '').split(':', 1)[0];
    if (code === 'folder_merge_grant_invalid' || detail === 'Choose a file or folder for this operation again') {
      grant = null;
      files = [];
      fileName = '';
      filesLoaded = false;
      allowUnencrypted = false;
      clearPreview();
      error = 'folderMerge.grantError';
    } else if (code === 'folder_merge_preview_stale') {
      error = 'folderMerge.staleError';
    } else if (code === 'folder_merge_limit') {
      error = action === 'list' ? 'folderMerge.folderLimit' : 'folderMerge.transferLimit';
    } else if (code === 'folder_merge_package_invalid') {
      error = 'folderMerge.packageError';
    } else {
      error = errors[action];
    }
  }

  async function loadFiles(grantId: string) {
    try {
      files = await listFolderMergeFiles(grantId);
      filesLoaded = true;
      if (fileName && !files.some((file) => file.file_name === fileName)) {
        fileName = '';
        clearPreview();
      }
    } catch (cause) {
      files = [];
      filesLoaded = false;
      fileName = '';
      clearPreview();
      reportError('list', cause);
    }
  }

  async function chooseFolder() {
    if (busy) return;

    busy = 'pick';
    error = null;
    try {
      const selection = await pickLocalFile('folder_merge', { title: t('folderMerge.chooseFolder') });
      if (!selection) return;

      grant = selection;
      files = [];
      filesLoaded = false;
      fileName = '';
      exported = null;
      applied = null;
      allowUnencrypted = false;
      clearPreview();
      await loadFiles(selection.grant_id);
    } catch (cause) {
      reportError('pick', cause);
    } finally {
      busy = null;
    }
  }

  async function refreshFiles() {
    if (busy || !grant) return;

    busy = 'list';
    error = null;
    clearPreview();
    try {
      await loadFiles(grant.grant_id);
    } finally {
      busy = null;
    }
  }

  async function exportFile() {
    if (busy || !grant || !allowUnencrypted) return;

    const grantId = grant.grant_id;
    busy = 'export';
    error = null;
    exported = null;
    allowUnencrypted = false;
    try {
      exported = await exportFolderMerge(grantId, true);
      await loadFiles(grantId);
    } catch (cause) {
      reportError('export', cause);
    } finally {
      busy = null;
    }
  }

  async function previewFile() {
    if (busy || !grant || !fileName) return;

    busy = 'preview';
    error = null;
    applied = null;
    clearPreview();
    try {
      preview = await previewFolderMerge(grant.grant_id, fileName);
      await tick();
      previewHeading?.focus();
    } catch (cause) {
      reportError('preview', cause);
    } finally {
      busy = null;
    }
  }

  async function reloadWorkspace() {
    busy = 'reload';
    reloadFailed = false;
    try {
      await onMerged();
    } catch {
      reloadFailed = true;
    } finally {
      busy = null;
    }
  }

  async function applyMerge() {
    if (busy || !grant || !preview || !allResolved || !hasChanges) return;

    const selection = preview;
    const grantId = grant.grant_id;
    const resolutions: FolderMergeResolution[] = Array.from(choices, ([id, choice]) => ({ id, choice }));

    busy = 'apply';
    error = null;
    clearPreview();
    try {
      applied = await applyFolderMerge(grantId, selection, resolutions);
    } catch (cause) {
      reportError('apply', cause);
      busy = null;
      await tick();
      (previewButton ?? folderButton)?.focus();
      return;
    }

    await reloadWorkspace();
    await tick();
    appliedMessage?.focus();
  }
</script>

<section class="card" aria-labelledby={sectionId + '-heading'}>
  <div class="card-header">
    <h2 id={sectionId + '-heading'}>{t('folderMerge.title')}</h2>
  </div>
  <div class="card-body merge-body">
    <div class="intro">
      <p>{t('folderMerge.description')}</p>
      <p>{t('folderMerge.supported')} {t('folderMerge.limits')}</p>
    </div>

    <div class="folder-bar">
      <button class="btn btn-secondary btn-sm" type="button" disabled={busy !== null} bind:this={folderButton} onclick={chooseFolder}>
        {t(grant ? 'folderMerge.changeFolder' : 'folderMerge.chooseFolder')}
      </button>
      {#if grant}
        <bdi dir="ltr" class="file-path">{grant.display_path}</bdi>
      {:else}
        <span class="hint">{t('folderMerge.noFolder')}</span>
      {/if}
    </div>

    <div class="transfer-actions">
      <div class="action">
        <h3>{t('folderMerge.exportTitle')}</h3>
        <p class="warning">{t('folderMerge.exportWarning')}</p>
        <label class="choice">
          <input type="checkbox" bind:checked={allowUnencrypted} disabled={!grant || busy !== null} />
          {t('folderMerge.exportConsent')}
        </label>
        <div>
          <button class="btn btn-secondary btn-sm" type="button" disabled={!grant || !allowUnencrypted || busy !== null} onclick={exportFile}>
            {t('folderMerge.exportButton')}
          </button>
        </div>
        {#if exported}
          <p class="success" role="status">{t('folderMerge.exported', { file: exported.file_name, count: exported.record_count })}</p>
        {/if}
      </div>
      <div class="action">
        <h3>{t('folderMerge.importTitle')}</h3>
        <p class="hint">{t('folderMerge.importHint')}</p>
        {#if files.length > 0}
          <label class="file-label">
            {t('folderMerge.transferFile')}
            <select class="select" bind:value={fileName} disabled={busy !== null} onchange={() => {
              clearPreview();
              applied = null;
              error = null;
            }}>
              <option value="">{t('folderMerge.chooseFile')}</option>
              {#each files as file (file.file_name)}
                <option dir="auto" value={file.file_name}>
                  {file.modified_at
                    ? t('folderMerge.fileOption', { file: file.file_name, date: displayDate(file.modified_at) })
                    : file.file_name}
                </option>
              {/each}
            </select>
          </label>
        {:else if filesLoaded}
          <p class="hint">{t('folderMerge.emptyFolder')}</p>
        {/if}
        {#if grant}
          <div class="buttons">
            <button class="btn btn-secondary btn-sm" type="button" disabled={!fileName || busy !== null || reloadFailed} bind:this={previewButton} onclick={previewFile}>
              {t('folderMerge.previewButton')}
            </button>
            <button class="btn btn-ghost btn-sm" type="button" disabled={busy !== null} onclick={refreshFiles}>
              {t('folderMerge.refreshFiles')}
            </button>
          </div>
        {/if}
      </div>
    </div>

    {#if busy}
      <p class="hint" role="status">{t('folderMerge.working')}</p>
    {/if}
    {#if error}
      <p class="error" role="alert">{t(error)}</p>
    {/if}
    {#if applied}
      <p class="success" role="status" tabindex="-1" bind:this={appliedMessage}>
        {t('folderMerge.applied', {
          inserted: applied.inserted_count, updated: applied.updated_count,
          kept: applied.kept_local_count, unchanged: applied.unchanged_count, skipped: applied.skipped_count,
        })}
      </p>
    {/if}
    {#if reloadFailed}
      <div class="buttons">
        <p class="error" role="alert">{t('folderMerge.reloadError')}</p>
        <button class="btn btn-secondary btn-sm" type="button" disabled={busy !== null} onclick={reloadWorkspace}>
          {t('folderMerge.retryReload')}
        </button>
      </div>
    {/if}

    {#if preview}
      <div class="preview">
        <div class="preview-title">
          <h3 tabindex="-1" bind:this={previewHeading}>{t('folderMerge.previewTitle')}</h3>
          <p class="hint"><bdi dir="ltr" class="file-path">{preview.file_name}</bdi> · {t('folderMerge.fileDate', { date: displayDate(preview.exported_at) })}</p>
        </div>
        <dl class="counts">
          <div><dt>{t('folderMerge.newRecords')}</dt><dd>{preview.new_count}</dd></div>
          <div><dt>{t('folderMerge.unchangedRecords')}</dt><dd>{preview.unchanged_count}</dd></div>
          <div><dt>{t('folderMerge.conflictingRecords')}</dt><dd>{conflictCount}</dd></div>
          {#if preview.skipped_count > 0}
            <div><dt>{t('folderMerge.skippedRecords')}</dt><dd>{preview.skipped_count}</dd></div>
          {/if}
        </dl>
        {#if preview.skipped_count > 0}
          <p class="hint">{t('folderMerge.skippedHelp')}</p>
        {/if}
        {#if conflictCount > 0}
          <p class="hint">{t('folderMerge.conflictHelp')}</p>
          {#each visibleConflicts as conflict (conflict.id)}
            <fieldset class="conflict" disabled={busy !== null}>
              <legend>{t('folderMerge.conflictLabel', { kind: t('folderMerge.kinds.' + conflict.kind), name: conflict.label })}</legend>
              <table class="comparison">
                <thead>
                  <tr>
                    <th scope="col">{t('folderMerge.field')}</th>
                    <th scope="col">{t('folderMerge.local')}</th>
                    <th scope="col">{t('folderMerge.incoming')}</th>
                  </tr>
                </thead>
                <tbody>
                  {#each conflict.fields as field (field.name)}
                    <tr>
                      <th scope="row">{fieldLabel(field.name)}</th>
                      <td><bdi>{displayValue(field.name, field.local)}</bdi></td>
                      <td><bdi>{displayValue(field.name, field.incoming)}</bdi></td>
                    </tr>
                  {/each}
                </tbody>
              </table>
              <div class="choices">
                <label class="choice">
                  <input type="radio" name={sectionId + '-conflict-' + conflict.id} checked={choices.get(conflict.id) === 'local'} onchange={() => choices.set(conflict.id, 'local')} />
                  {t('folderMerge.keepLocal')}
                </label>
                <label class="choice">
                  <input type="radio" name={sectionId + '-conflict-' + conflict.id} checked={choices.get(conflict.id) === 'incoming'} onchange={() => choices.set(conflict.id, 'incoming')} />
                  {t('folderMerge.useIncoming')}
                </label>
              </div>
            </fieldset>
          {/each}
        {/if}
        {#if conflictCount > conflictsPerPage}
          <nav class="buttons" aria-label={t('folderMerge.conflictingRecords')}>
            <button type="button" class="btn btn-secondary btn-sm" disabled={firstConflict === 0 || busy !== null} onclick={() => moveConflictPage(-1)}>
              {t('common.previous')}
            </button>
            <p class="hint" role="status">{t('folderMerge.conflictRange', { first: firstConflict + 1, last: lastConflict, total: conflictCount })}</p>
            <button type="button" class="btn btn-secondary btn-sm" disabled={lastConflict === conflictCount || busy !== null} onclick={() => moveConflictPage(1)}>
              {t('common.next')}
            </button>
          </nav>
        {/if}
        {#if hasChanges}
          <div class="preview-footer buttons">
            <button class="btn btn-primary" type="button" disabled={!allResolved || busy !== null} onclick={() => (confirming = true)}>
              {t('folderMerge.reviewApply')}
            </button>
            {#if conflictCount > 0}
              <p class="hint" role="status">{t('folderMerge.resolved', { resolved: choices.size, total: conflictCount })}</p>
            {/if}
          </div>
        {:else}
          <p class="hint">{t('folderMerge.nothingToMerge')}</p>
        {/if}
      </div>
    {/if}
  </div>
</section>

<Modal bind:open={confirming} title={t('folderMerge.confirmTitle')} closeOnBackdrop={false}>
  {#snippet body()}
    <p>{t('folderMerge.confirmHelp')}</p>
    <dl class="counts confirm-counts">
      <div><dt>{t('folderMerge.confirmAdded')}</dt><dd>{preview?.new_count ?? 0}</dd></div>
      <div><dt>{t('folderMerge.confirmUpdated')}</dt><dd>{incomingCount}</dd></div>
      <div><dt>{t('folderMerge.confirmKept')}</dt><dd>{choices.size - incomingCount}</dd></div>
    </dl>
  {/snippet}
  {#snippet footer()}
    <button class="btn btn-secondary" type="button" onclick={() => (confirming = false)}>
      {t('common.cancel')}
    </button>
    <button class="btn btn-primary" type="button" onclick={applyMerge}>
      {t('folderMerge.applyButton')}
    </button>
  {/snippet}
</Modal>

<style>
  h2,
  h3,
  p {
    margin: 0;
  }

  h2 {
    font-size: var(--text-md);
    font-weight: var(--weight-semibold);
  }

  h3 {
    font-size: var(--text-sm);
    font-weight: var(--weight-semibold);
  }

  .merge-body,
  .intro,
  .action,
  .preview,
  .preview-title {
    display: grid;
    gap: var(--space-3);
    min-inline-size: 0;
  }

  .merge-body,
  .preview {
    gap: var(--space-5);
  }

  .intro,
  .hint,
  .warning,
  .success,
  .error,
  .file-path,
  .choice {
    font-size: var(--text-sm);
  }

  .intro,
  .hint {
    color: var(--text-secondary);
  }

  .warning {
    color: var(--text-warning);
  }

  .success { color: var(--text-success); }
  .error { color: var(--text-danger); }

  .folder-bar,
  .buttons,
  .choices {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-3);
  }

  .folder-bar {
    padding: var(--space-3);
    background-color: var(--surface-default);
    border-radius: var(--radius-md);
  }

  .file-path {
    font-family: var(--font-mono);
    color: var(--text-secondary);
    overflow-wrap: anywhere;
  }

  .transfer-actions {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 16rem), 1fr));
    gap: var(--space-4);
  }

  .action {
    align-content: start;
    padding: var(--space-4);
    border: var(--border-width) solid var(--border-default);
    border-radius: var(--radius-md);
  }

  .choice {
    display: flex;
    align-items: baseline;
    gap: var(--space-2);
  }

  .choice input {
    flex-shrink: 0;
    margin: 0;
  }

  .file-label {
    display: grid;
    gap: var(--space-1);
    color: var(--text-secondary);
    font-size: var(--text-xs);
  }

  .file-label select {
    inline-size: 100%;
    min-inline-size: 0;
  }

  .preview {
    padding-block-start: var(--space-5);
    border-block-start: var(--border-width) solid var(--border-default);
  }

  .counts {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 6rem), 1fr));
    gap: var(--space-3);
    margin: 0;
  }

  .counts div {
    padding: var(--space-3);
    background-color: var(--surface-default);
    border-radius: var(--radius-sm);
    overflow-wrap: anywhere;
  }

  .counts dt {
    color: var(--text-secondary);
    font-size: var(--text-xs);
  }

  .counts dd {
    margin: 0;
    font-variant-numeric: tabular-nums;
    font-size: var(--text-md);
    font-weight: var(--weight-semibold);
  }

  .confirm-counts {
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 8rem), 1fr));
    margin-block-start: var(--space-4);
  }

  .conflict {
    min-inline-size: 0;
    margin: 0;
    padding: var(--space-3);
    border: var(--border-width) solid var(--border-default);
    border-radius: var(--radius-md);
  }

  .conflict legend {
    max-inline-size: 100%;
    padding-inline: var(--space-2);
    font-size: var(--text-sm);
    font-weight: var(--weight-semibold);
    overflow-wrap: anywhere;
  }

  .comparison {
    table-layout: fixed;
    inline-size: 100%;
    border-collapse: collapse;
    font-size: var(--text-xs);
  }

  .comparison th,
  .comparison td {
    padding: var(--space-2);
    border-block-end: var(--border-width) solid var(--border-subtle);
    text-align: start;
    vertical-align: top;
    overflow-wrap: anywhere;
  }

  .comparison th {
    color: var(--text-secondary);
    font-weight: var(--weight-medium);
  }

  .comparison th:first-child { inline-size: 24%; }
  .comparison td { white-space: pre-wrap; }

  .choices {
    margin-block-start: var(--space-3);
    padding-inline: var(--space-2);
  }

  .choices label {
    padding-block: var(--space-1);
  }
</style>
