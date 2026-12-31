import { createContext } from 'svelte';
import type { ProtectionStatus } from '$lib/api/protection';

interface WorkspaceProtection {
  readonly status: ProtectionStatus | null;
  updateStatus(next: ProtectionStatus): void;
}

export const [getWorkspaceProtection, setWorkspaceProtection] = createContext<WorkspaceProtection>();
