import { readFileSync, writeFileSync, existsSync, unlinkSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { safeStorage } from 'electron';

/**
 * Local secret storage for optional source credentials.
 *
 * Only one secret exists today — the USAJOBS API key — and it is worth very
 * little: the key is free, tied to an email address, and grants read-only
 * access to a public government job feed. It is still handled properly, because
 * "it's only a job board key" is how credentials end up in git.
 *
 * `safeStorage` puts the ciphertext key in the OS keychain (Keychain on macOS,
 * DPAPI on Windows, libsecret/kwallet on Linux). Where the OS offers no such
 * facility — a Linux box with no keyring daemon — encryption is unavailable and
 * the value is stored in plain text in a 0600 file inside the app's own data
 * directory, with `encrypted: false` reported so the UI can say so plainly
 * rather than implying a protection that is not there.
 *
 * Nothing here is exported, synced, or logged. The credentials file is
 * deliberately kept out of the JSON export.
 */

export interface UsaJobsCredentials {
  apiKey: string;
  /** The email registered with USAJOBS; their API requires it as User-Agent. */
  email: string;
}

export interface SourceCredentials {
  usajobs?: UsaJobsCredentials;
}

interface StoredFile {
  version: 1;
  encrypted: boolean;
  /** Base64 ciphertext when encrypted, otherwise the raw JSON string. */
  payload: string;
}

const FILENAME = 'credentials.json';

export class SecretStore {
  private readonly file: string;
  private cache: SourceCredentials | null = null;

  constructor(
    dataDir: string,
    /** Called when the file could not be locked down; wired to the logger. */
    private readonly onWarning?: (message: string) => void,
  ) {
    this.file = join(dataDir, FILENAME);
  }

  /** Whether the OS can actually encrypt at rest on this machine. */
  isEncryptionAvailable(): boolean {
    try {
      return safeStorage.isEncryptionAvailable();
    } catch {
      // Not available outside a running Electron app (tests, CLI tooling).
      return false;
    }
  }

  read(): SourceCredentials {
    if (this.cache) return this.cache;
    if (!existsSync(this.file)) {
      this.cache = {};
      return this.cache;
    }

    try {
      const stored = JSON.parse(readFileSync(this.file, 'utf8')) as StoredFile;
      const json = stored.encrypted
        ? safeStorage.decryptString(Buffer.from(stored.payload, 'base64'))
        : stored.payload;
      this.cache = JSON.parse(json) as SourceCredentials;
    } catch {
      // A corrupt or undecryptable file (restored to a different machine, for
      // instance) must not stop the app starting. The user re-enters the key.
      this.cache = {};
    }
    return this.cache;
  }

  write(credentials: SourceCredentials): void {
    const json = JSON.stringify(credentials);
    const encrypted = this.isEncryptionAvailable();

    const stored: StoredFile = {
      version: 1,
      encrypted,
      payload: encrypted ? safeStorage.encryptString(json).toString('base64') : json,
    };

    writeFileSync(this.file, JSON.stringify(stored), { encoding: 'utf8', mode: 0o600 });
    try {
      // Re-assert the mode: writeFileSync's `mode` only applies on creation, so
      // an existing file keeps whatever permissions it already had.
      chmodSync(this.file, 0o600);
    } catch (err) {
      // A filesystem without POSIX modes is not a failure, but it does mean the
      // file is readable by other local users, which the caller should know.
      this.onWarning?.(
        `Could not restrict permissions on ${this.file}: ${err instanceof Error ? err.message : 'unknown error'}`,
      );
    }
    this.cache = credentials;
  }

  setUsaJobs(credentials: UsaJobsCredentials | null): void {
    const current = { ...this.read() };
    if (credentials) {
      current.usajobs = credentials;
    } else {
      delete current.usajobs;
    }
    this.write(current);
  }

  /**
   * Status for the UI.
   *
   * The key itself is never returned across IPC — only whether one is set, and
   * the email, which the user typed and needs to see to confirm it matches
   * their USAJOBS registration.
   */
  status(): {
    usajobsConfigured: boolean;
    usajobsEmail: string | null;
    encryptionAvailable: boolean;
    storagePath: string;
  } {
    const credentials = this.read();
    return {
      usajobsConfigured: Boolean(credentials.usajobs?.apiKey),
      usajobsEmail: credentials.usajobs?.email ?? null,
      encryptionAvailable: this.isEncryptionAvailable(),
      storagePath: this.file,
    };
  }

  clear(): void {
    if (existsSync(this.file)) unlinkSync(this.file);
    this.cache = {};
  }
}
