import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Secret storage.
 *
 * `safeStorage` only works inside a running Electron app, so it is stubbed
 * here. Both branches matter: the encrypted path is what ships, and the plain
 * path is what a Linux box with no keyring falls back to — and the fallback has
 * to be honest about itself rather than quietly pretending to be encrypted.
 */

const encryptionAvailable = vi.fn(() => true);

vi.mock('electron', () => ({
  safeStorage: {
    isEncryptionAvailable: () => encryptionAvailable(),
    // A reversible stand-in for the OS keychain: enough to prove the value is
    // transformed on the way to disk and restored on the way back.
    encryptString: (plain: string) => Buffer.from(`enc:${plain}`, 'utf8'),
    decryptString: (buffer: Buffer) => {
      const text = buffer.toString('utf8');
      if (!text.startsWith('enc:')) throw new Error('not encrypted by this keychain');
      return text.slice(4);
    },
  },
}));

const { SecretStore } = await import('./secrets.js');

let dir = '';

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'jobos-secrets-'));
  encryptionAvailable.mockReturnValue(true);
});

afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = '';
  vi.clearAllMocks();
});

const credentialsFile = (): string => join(dir, 'credentials.json');

describe('SecretStore', () => {
  it('reports nothing configured on a fresh install', () => {
    const store = new SecretStore(dir);
    expect(store.status().usajobsConfigured).toBe(false);
    expect(store.status().usajobsEmail).toBeNull();
    expect(store.read()).toEqual({});
  });

  it('round-trips a credential through a new store instance', () => {
    new SecretStore(dir).setUsaJobs({ apiKey: 'secret-key', email: 'user@example.com' });

    // A second instance reads from disk rather than the first one's cache.
    const reopened = new SecretStore(dir);
    expect(reopened.read().usajobs).toEqual({ apiKey: 'secret-key', email: 'user@example.com' });
    expect(reopened.status().usajobsConfigured).toBe(true);
    expect(reopened.status().usajobsEmail).toBe('user@example.com');
  });

  /**
   * The point of the whole class: the key must not be sitting in plain text on
   * disk when the OS offers a keychain.
   */
  it('does not write the key in plain text when encryption is available', () => {
    new SecretStore(dir).setUsaJobs({ apiKey: 'super-secret-key', email: 'user@example.com' });

    const onDisk = readFileSync(credentialsFile(), 'utf8');
    expect(onDisk).not.toContain('super-secret-key');
    expect(JSON.parse(onDisk).encrypted).toBe(true);
  });

  it('restricts the file to the owner', () => {
    new SecretStore(dir).setUsaJobs({ apiKey: 'k', email: 'user@example.com' });
    expect(statSync(credentialsFile()).mode & 0o777).toBe(0o600);
  });

  /**
   * With no keychain the value cannot be protected, and the UI is told so
   * rather than being allowed to claim encryption that did not happen.
   */
  it('falls back to plain storage and reports it honestly', () => {
    encryptionAvailable.mockReturnValue(false);
    const store = new SecretStore(dir);
    store.setUsaJobs({ apiKey: 'plain-key', email: 'user@example.com' });

    expect(store.status().encryptionAvailable).toBe(false);
    expect(JSON.parse(readFileSync(credentialsFile(), 'utf8')).encrypted).toBe(false);
    expect(new SecretStore(dir).read().usajobs?.apiKey).toBe('plain-key');
  });

  it('clears a credential without leaving the key behind', () => {
    const store = new SecretStore(dir);
    store.setUsaJobs({ apiKey: 'secret-key', email: 'user@example.com' });
    store.setUsaJobs(null);

    expect(store.status().usajobsConfigured).toBe(false);
    expect(readFileSync(credentialsFile(), 'utf8')).not.toContain('secret-key');
    expect(new SecretStore(dir).read().usajobs).toBeUndefined();
  });

  /**
   * A credentials file copied to another machine cannot be decrypted there.
   * Starting the app must still work — the user just re-enters the key.
   */
  it('recovers from an undecryptable file instead of failing to start', () => {
    writeFileSync(
      credentialsFile(),
      JSON.stringify({ version: 1, encrypted: true, payload: 'bm90LXZhbGlk' }),
      'utf8',
    );

    const store = new SecretStore(dir);
    expect(store.read()).toEqual({});
    expect(store.status().usajobsConfigured).toBe(false);
  });

  it('recovers from a corrupt file', () => {
    writeFileSync(credentialsFile(), 'not json at all', 'utf8');
    expect(new SecretStore(dir).read()).toEqual({});
  });

  it('clear() removes the file entirely', () => {
    const store = new SecretStore(dir);
    store.setUsaJobs({ apiKey: 'k', email: 'user@example.com' });
    store.clear();
    expect(store.read()).toEqual({});
    expect(() => statSync(credentialsFile())).toThrow();
  });

  it('reports where the file lives, so the user can find and delete it', () => {
    expect(new SecretStore(dir).status().storagePath).toBe(credentialsFile());
  });
});
