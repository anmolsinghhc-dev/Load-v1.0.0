import { describe, expect, it } from 'vitest';
import { generateMcpToken, hashMcpToken, readMcpToken, visibleMcpTokenPrefix } from './auth';

describe('MCP token helpers', () => {
  it('generates opaque Load-prefixed tokens', () => {
    const first = generateMcpToken();
    const second = generateMcpToken();
    expect(first).toMatch(/^ld_[A-Za-z0-9_-]{40,}$/);
    expect(second).not.toBe(first);
    expect(visibleMcpTokenPrefix(first)).toMatch(/^ld_.+\.\.\.$/);
  });

  it('hashes tokens deterministically without retaining the token', () => {
    const token = 'ld_test-token';
    expect(hashMcpToken(token)).toHaveLength(64);
    expect(hashMcpToken(token)).toBe(hashMcpToken(token));
    expect(hashMcpToken(token)).not.toContain(token);
  });

  it('accepts bearer, custom header and query token authentication', () => {
    expect(
      readMcpToken(
        new Request('https://load.example/mcp', {
          headers: { Authorization: 'Bearer ld_bearer' },
        }),
      ),
    ).toBe('ld_bearer');
    expect(
      readMcpToken(
        new Request('https://load.example/mcp', {
          headers: { 'X-Load-Token': 'ld_header' },
        }),
      ),
    ).toBe('ld_header');
    expect(readMcpToken(new Request('https://load.example/mcp?token=ld_query'))).toBe(
      'ld_query',
    );
  });
});
