export const SMTP_PROBE_PORTS = [25, 465, 587] as const;
export const IMAP_PROBE_PORTS = [143, 993] as const;

export function parseAllowedEmailProbePort(
  raw: string,
  allowedPorts: readonly number[],
): number | null {
  const port = Number(raw);
  return Number.isInteger(port) && allowedPorts.includes(port) ? port : null;
}
