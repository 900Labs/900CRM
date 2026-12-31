import { describe, expect, it } from 'vitest';
import {
  IMAP_PROBE_PORTS,
  parseAllowedEmailProbePort,
  SMTP_PROBE_PORTS,
} from './emailProbe';

describe('email probe ports', () => {
  it('accepts only the standard SMTP and IMAP ports', () => {
    expect(SMTP_PROBE_PORTS.map((port) => parseAllowedEmailProbePort(String(port), SMTP_PROBE_PORTS)))
      .toEqual([25, 465, 587]);
    expect(IMAP_PROBE_PORTS.map((port) => parseAllowedEmailProbePort(String(port), IMAP_PROBE_PORTS)))
      .toEqual([143, 993]);
    expect(parseAllowedEmailProbePort('993', SMTP_PROBE_PORTS)).toBeNull();
    expect(parseAllowedEmailProbePort('587', IMAP_PROBE_PORTS)).toBeNull();
  });

  it('rejects custom, malformed, fractional, and out-of-range ports', () => {
    for (const raw of ['2525', '25.5', '25x', '0', '65536', '']) {
      expect(parseAllowedEmailProbePort(raw, SMTP_PROBE_PORTS)).toBeNull();
    }
  });
});
