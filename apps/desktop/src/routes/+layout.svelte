<script lang="ts">
  /**
   * +layout.svelte — Root application layout for 900CRM.
   *
   * Renders:
   *   - App sidebar with navigation links
   *   - Main content area (slot for child routes)
   *   - Toast notification overlay
   *
   * Applies theme (data-theme) and direction (dir) from settings store.
   * Loads settings and initial data on mount.
   */

  import '../app.css';
  import '$lib/components/recordBadges.css';
  import appIconUrl from '../../src-tauri/icons/app-icon.svg?url&no-inline';
  import { onMount, tick } from 'svelte';
  import { listen } from '@tauri-apps/api/event';
  import { t, isLocaleReady, isRtl } from '$lib/i18n';
  import { uiStore } from '$lib/stores/ui';
  import { settingsStore } from '$lib/stores/settings';
  import Toast from '$lib/components/Toast.svelte';
  import SearchBar from '$lib/components/SearchBar.svelte';
  import type { SearchResult } from '$lib/stores/ui';
  import GlobalModalHost from '$lib/components/GlobalModalHost.svelte';
  import UpdateInstallDialog from '$lib/components/UpdateInstallDialog.svelte';
  import { startActivityReminderService } from '$lib/services/activityReminders';
  import { currentHashPath, navigateHash } from '$lib/utils/hashRouter';
  import { reviewCountsStore } from '$lib/stores/reviewCounts';
  import CommandPalette from '$lib/components/CommandPalette.svelte';
  import ShortcutSheet from '$lib/components/ShortcutSheet.svelte';
  import BrandMark from '$lib/components/BrandMark.svelte';
  import WorkspaceGate from '$lib/components/WorkspaceGate.svelte';
  import {
    getProtectionStatus,
    lockWorkspace,
    protectionErrorMessage,
    unlockWorkspace,
    type ProtectionStatus,
    type UnlockCredentials,
  } from '$lib/api/protection';
  import { setWorkspaceProtection } from '$lib/stores/workspaceProtection';
  import { focusGlobalSearch, workspaceShortcut } from '$lib/utils/keyboard';
  import { searchResultHref } from '$lib/utils/searchResults';

  // ── Child route ──────────────────────────────────────────────────────────────

  let { children } = $props();

  // ── State ───────────────────────────────────────────────────────────────────

  let currentRoute = $state('/');
  let commandPaletteOpen = $state(false);
  let shortcutSheetOpen = $state(false);
  let protection = $state.raw<ProtectionStatus | null>(null);
  let gatePending = $state(false);
  let gateFailure = $state<string | null>(null);
  let workspaceWasOpen = false;
  let reloadingLockedWorkspace = false;
  let removeLockListener: (() => void) | undefined;
  const workspaceOpen = $derived(protection?.locked === false && !gatePending);

  setWorkspaceProtection({
    get status() { return protection; },
    updateStatus: applyProtectionStatus,
  });

  function applyProtectionStatus(next: ProtectionStatus) {
    if (reloadingLockedWorkspace) return;
    if (next.locked && workspaceWasOpen) {
      forgetWorkspace();
      return;
    }
    protection = next;
    if (!next.locked) workspaceWasOpen = true;
  }

  async function checkProtection() {
    if (gatePending) return;
    gatePending = true;
    gateFailure = null;
    protection = null;
    try {
      applyProtectionStatus(await getProtectionStatus());
    } catch {
      gateFailure = 'protection.statusFailed';
    } finally {
      gatePending = false;
    }
  }

  async function openProtectedWorkspace(credentials: UnlockCredentials) {
    if (gatePending || protection?.locked !== true) return;
    gatePending = true;
    gateFailure = null;
    try {
      const unlocked = await unlockWorkspace(credentials);
      if (reloadingLockedWorkspace) return;
      if (unlocked.locked) {
        gateFailure = 'protection.unlockFailed';
      } else {
        applyProtectionStatus(unlocked);
      }
    } catch (error) {
      gateFailure = protectionErrorMessage(error) ?? 'protection.unlockFailed';
    } finally {
      gatePending = false;
    }
  }

  function forgetWorkspace() {
    if (reloadingLockedWorkspace) return;
    reloadingLockedWorkspace = true;
    protection = null;
    disposeLockListener();
    void tick().then(() => {
      // Discard the webview's CRM stores and in-flight responses.
      try {
        window.history.replaceState(window.history.state, '', '#/');
      } finally {
        window.location.reload();
      }
    });
  }

  function disposeLockListener() {
    const cleanup = removeLockListener;
    removeLockListener = undefined;
    if (cleanup) void Promise.resolve(cleanup()).catch(() => {});
  }

  async function handleLockNow() {
    if (!workspaceOpen || gatePending) return;
    commandPaletteOpen = false;
    shortcutSheetOpen = false;
    gatePending = true;
    gateFailure = null;
    try {
      const locked = await lockWorkspace();
      if (!locked.locked) throw new Error('Workspace did not lock');
      forgetWorkspace();
    } catch {
      if (reloadingLockedWorkspace) return;
      protection = null;
      gatePending = false;
      gateFailure = 'protection.lockFailed';
    }
  }

  // ── Navigation ─────────────────────────────────────────────────────────────

  interface NavItem {
    id: string;
    label: () => string;
    href: string;
    icon: string;
    badge?: () => number;
  }

  interface NavSection {
    id: string;
    label: () => string;
    items: NavItem[];
  }

  const workspaceItems: NavItem[] = [
    {
      id: 'dashboard',
      label: () => t('nav.dashboard'),
      href: '/',
      icon: 'M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6',
    },
    {
      id: 'leads',
      label: () => t('nav.leads'),
      href: '/leads',
      icon: 'M16 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2M8.5 11a4 4 0 100-8 4 4 0 000 8M20 8v6M23 11h-6',
    },
    {
      id: 'contacts',
      label: () => t('nav.contacts'),
      href: '/contacts',
      icon: 'M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2M9 11a4 4 0 100-8 4 4 0 000 8zm8 2a2 2 0 100-4 2 2 0 000 4zm4 8v-2a4 4 0 00-3-3.87',
    },
    {
      id: 'organizations',
      label: () => t('nav.organizations'),
      href: '/organizations',
      icon: 'M3 21h18M5 21V7l8-4v18M19 21V11l-6-3M9 9h1m-1 4h1m-1 4h1m4-6h1m-1 4h1',
    },
    {
      id: 'pipeline',
      label: () => t('nav.pipeline'),
      href: '/pipeline',
      icon: 'M9 17V7m0 10a2 2 0 01-2 2H5a2 2 0 01-2-2V7a2 2 0 012-2h2a2 2 0 012 2m0 10a2 2 0 002 2h2a2 2 0 002-2M9 7a2 2 0 012-2h2a2 2 0 012 2m0 10V7m0 10a2 2 0 002 2h2a2 2 0 002-2V7a2 2 0 00-2-2h-2a2 2 0 00-2 2',
    },
    {
      id: 'activities',
      label: () => t('nav.activities'),
      href: '/activities',
      icon: 'M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-3 7l2 2 4-4',
    },
    {
      id: 'reports',
      label: () => t('nav.reports'),
      href: '/reports',
      icon: 'M4 19V5m0 14h16M8 16v-5m4 5V8m4 8v-9',
    },
  ];

  const reviewItems: NavItem[] = [
    {
      id: 'pending-actions',
      label: () => t('nav.pendingActions'),
      href: '/pending-actions',
      icon: 'M12 6v6l4 2M21 12a9 9 0 11-9-9M19 3v5h-5',
      badge: () => reviewCountsStore.pendingCount,
    },
    {
      id: 'audit-log',
      label: () => t('nav.auditLog'),
      href: '/audit-log',
      icon: 'M9 12h6M9 16h6M9 8h6M5 4h14v16H5zM5 8H3m2 4H3m2 4H3',
    },
  ];

  const adminItems: NavItem[] = [
    {
      id: 'settings',
      label: () => t('nav.settings'),
      href: '/settings',
      icon: 'M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z M15 12a3 3 0 11-6 0 3 3 0 016 0z',
    },
  ];

  const navSections: NavSection[] = [
    {
      id: 'workspace',
      label: () => t('nav.sections.workspace'),
      items: workspaceItems,
    },
    {
      id: 'review',
      label: () => t('nav.sections.review'),
      items: reviewItems,
    },
    {
      id: 'admin',
      label: () => t('nav.sections.admin'),
      items: adminItems,
    },
  ];

  // ── Helpers ─────────────────────────────────────────────────────────────────

  function focusMain() {
    document.getElementById('main-content')?.focus();
  }

  function navigate(href: string) {
    currentRoute = href;
    navigateHash(href);
    // Let the route render and any closing dialog finish restoring focus first.
    void tick().then(focusMain);
  }

  function isActive(href: string, route: string): boolean {
    if (route.startsWith('/deals/')) return href === '/pipeline';
    return href === route || (href !== '/' && route.startsWith(`${href}/`));
  }

  function itemTitle(section: NavSection, item: NavItem): string | undefined {
    const count = item.badge?.() ?? 0;
    const label = count > 0
      ? t('nav.pendingActionsCount', { count: reviewCountsStore.formatCount() })
      : item.label();
    return uiStore.sidebarCollapsed ? `${section.label()}: ${label}` : undefined;
  }

  async function handleWorkspaceKeydown(event: KeyboardEvent) {
    // Escape can arrive before an overlay has taken focus.
    if (event.key === 'Escape' && !event.isComposing && (commandPaletteOpen || shortcutSheetOpen)) {
      event.preventDefault();
      commandPaletteOpen = false;
      shortcutSheetOpen = false;
      return;
    }

    const shortcut = workspaceShortcut(event);
    if (!shortcut) return;
    if (commandPaletteOpen || shortcutSheetOpen) {
      if (shortcut.action !== 'palette') return;
      event.preventDefault();
      if (commandPaletteOpen) return;
      // Restore focus to the sheet's trigger before the palette captures it.
      shortcutSheetOpen = false;
      await tick();
    } else if (document.querySelector('[aria-modal="true"]')) {
      // An editor or deal drawer owns keyboard input until dismissed.
      return;
    }

    event.preventDefault();
    switch (shortcut.action) {
      case 'palette': commandPaletteOpen = true; break;
      case 'shortcuts': shortcutSheetOpen = true; break;
      case 'search': focusGlobalSearch(); break;
      case 'navigate': navigate(shortcut.href); break;
    }
  }

  function handleSearchResult(result: SearchResult) {
    const href = searchResultHref(result);
    if (href) navigate(href);
  }

  // ── Lifecycle ────────────────────────────────────────────────────────────────

  onMount(() => {
    let active = true;
    void listen('workspace-locked', forgetWorkspace).then((unlisten) => {
      if (active && !reloadingLockedWorkspace) removeLockListener = unlisten;
      else void Promise.resolve(unlisten()).catch(() => {});
    }).catch(() => {
      // Explicit Lock now still discards the document if events are unavailable.
    }).finally(() => {
      if (active && !reloadingLockedWorkspace) void checkProtection();
    });
    return () => {
      active = false;
      disposeLockListener();
    };
  });

  $effect(() => {
    if (!workspaceOpen) return;

    // Detect current route from hash
    currentRoute = currentHashPath();

    // Listen for hash changes
    const handleHashChange = () => {
      currentRoute = currentHashPath();
    };
    window.addEventListener('hashchange', handleHashChange);
    window.addEventListener('keydown', handleWorkspaceKeydown);

    let isActive = true;
    let stopReminderService = () => {};

    void (async () => {
      // Load settings (applies theme + locale)
      await settingsStore.loadSettings();
      if (!isActive) return;
      void reviewCountsStore.refresh();
      stopReminderService = startActivityReminderService();
    })();

    return () => {
      isActive = false;
      window.removeEventListener('hashchange', handleHashChange);
      window.removeEventListener('keydown', handleWorkspaceKeydown);
      stopReminderService();
    };
  });
</script>

<svelte:head>
  <link rel="icon" type="image/svg+xml" href={appIconUrl} />
</svelte:head>

{#if workspaceOpen}
<!-- Explicit tab stops keep the skip and sidebar links reachable in WebKit. -->
<a
  class="skip-link"
  tabindex="0"
  href="#main-content"
  onclick={(event) => {
    event.preventDefault();
    focusMain();
  }}
>
  {t('nav.skipToContent')}
</a>

<div class="app-shell">
  <!-- Sidebar -->
  <aside
    class="app-sidebar"
    class:collapsed={uiStore.sidebarCollapsed}
    aria-label={t('nav.mainNavigation')}
  >
    <!-- Logo -->
    <div class="sidebar-logo">
      <BrandMark size={28} />
      {#if !uiStore.sidebarCollapsed}
        <span class="sidebar-logo-text" dir="ltr">900CRM</span>
      {/if}
    </div>

    <!-- Navigation -->
    <nav class="sidebar-nav" aria-label={t('nav.mainNavigation')}>
      {#each navSections as section (section.id)}
        <div class="sidebar-nav-section">
          {#if !uiStore.sidebarCollapsed}
            <span class="nav-section-label">{section.label()}</span>
          {/if}

          {#each section.items as item (item.id)}
            {@const active = isActive(item.href, currentRoute)}
            <a
              class="nav-link"
              tabindex="0"
              class:active={active}
              href={`#${item.href}`}
              onclick={(e) => { e.preventDefault(); navigate(item.href); }}
              title={itemTitle(section, item)}
              aria-current={active ? 'page' : undefined}
              aria-label={item.badge?.()
                ? t('nav.pendingActionsCount', { count: reviewCountsStore.formatCount() })
                : item.label()}
            >
              <span class="nav-icon-wrap">
                <svg
                  class="nav-icon"
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.75"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                  style="flex-shrink: 0;"
                >
                  <path d={item.icon} />
                </svg>
                {#if uiStore.sidebarCollapsed && (item.badge?.() ?? 0) > 0}
                  <span class="nav-badge-dot" data-testid="nav-pending-dot"></span>
                {/if}
              </span>
              {#if !uiStore.sidebarCollapsed}
                <span class="nav-label">{item.label()}</span>
                {#if (item.badge?.() ?? 0) > 0}
                  <span class="nav-badge" data-testid="nav-pending-count">{reviewCountsStore.formatCount()}</span>
                {/if}
              {/if}
            </a>
          {/each}
        </div>
      {/each}
    </nav>

    <!-- Footer: collapse toggle -->
    <div class="sidebar-footer">
      <button
        class="nav-link"
        onclick={() => uiStore.toggleSidebar()}
        aria-label={uiStore.sidebarCollapsed ? t('nav.expandSidebar') : t('nav.collapseSidebar')}
        type="button"
        style="width: 100%;"
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.75"
          stroke-linecap="round"
          class="nav-icon sidebar-collapse-icon"
          aria-hidden="true"
          style="transform: rotate({uiStore.sidebarCollapsed !== isRtl() ? 180 : 0}deg); transition: transform var(--duration-normal) var(--ease-out);"
        >
          <path d="M11 19l-7-7 7-7m8 14l-7-7 7-7"/>
        </svg>
        {#if !uiStore.sidebarCollapsed}
          <span class="nav-label">{t('nav.collapse')}</span>
        {/if}
      </button>
    </div>
  </aside>

  <!-- Main content -->
  <main class="app-main" id="main-content" tabindex="-1" aria-label={t('nav.mainContent')}>
    <!-- Top bar with search -->
    <div class="top-bar">
      <SearchBar placeholder={t('common.search')} onselectresult={handleSearchResult} />
      {#if protection?.workspace_encrypted || protection?.app_lock_enabled}
        <button type="button" class="btn btn-secondary btn-sm lock-now" onclick={handleLockNow}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
            stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <rect x="5" y="10" width="14" height="11" rx="2" />
            <path d="M8 10V7a4 4 0 1 1 8 0v3" />
          </svg>
          {t('protection.lockNow')}
        </button>
      {/if}
    </div>

    <!-- Route content -->
    {#if isLocaleReady()}
      {@render children()}
    {:else}
      <div class="locale-loading">
        <svg class="animate-spin" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="var(--icon-accent)" stroke-width="2" aria-hidden="true">
          <path d="M21 12a9 9 0 11-6.219-8.56"/>
        </svg>
      </div>
    {/if}
  </main>
</div>

<!-- Repeated workspace shortcuts can leave focus on the same main landmark. -->
<span class="workspace-announcement" aria-live="polite" aria-atomic="true">
  {workspaceItems.find((item) => item.href === currentRoute)?.label() ?? ''}
</span>

<CommandPalette
  open={commandPaletteOpen}
  onclose={() => { commandPaletteOpen = false; }}
  onnavigate={(href) => { commandPaletteOpen = false; navigate(href); }}
/>
<ShortcutSheet
  open={shortcutSheetOpen}
  onclose={() => { shortcutSheetOpen = false; }}
/>
<GlobalModalHost />
<Toast />
{#if import.meta.env.VITE_900CRM_SIGNED_UPDATES === '1'}
  <UpdateInstallDialog />
{/if}
{:else}
  <WorkspaceGate status={protection} pending={gatePending} failure={gateFailure}
    onretry={checkProtection} onunlock={openProtectedWorkspace} />
{/if}

<style>
  .skip-link {
    position: absolute;
    inset-inline-start: var(--space-3);
    top: var(--space-3);
    z-index: 90;
    padding: var(--space-2) var(--space-3);
    background: var(--surface-app);
    border: var(--border-width) solid var(--border-default);
    border-radius: var(--radius-sm);
    color: var(--text-primary);
    text-decoration: none;
    transform: translateY(-160%);
  }

  .skip-link:focus {
    transform: none;
  }

  .workspace-announcement {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }

  .app-main:focus-visible {
    outline-offset: -2px;
  }

  .top-bar {
    display: flex;
    align-items: center;
    padding: var(--space-3) var(--space-8);
    border-block-end: var(--border-width) solid var(--border-subtle);
    flex-shrink: 0;
    height: 48px;
    background-color: var(--surface-app);
    gap: var(--space-4);
  }

  .lock-now {
    margin-inline-start: auto;
    flex-shrink: 0;
  }

  .locale-loading {
    flex: 1;
    display: flex;
    align-items: center;
    justify-content: center;
  }
</style>
