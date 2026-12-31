/**
 * Tauri's dialog plugin replaces the browser's synchronous confirm with an
 * async function. Only an explicit yes may authorize a destructive action.
 */
export async function confirmAction(message: string): Promise<boolean> {
  try {
    return (await window.confirm(message)) === true;
  } catch {
    // No answer is available if the native dialog fails to open.
    return false;
  }
}
