import type { Logger } from '@jobos/shared';
import { errorMessage } from '@jobos/shared';

export interface LocalAIStatus {
  available: boolean;
  provider: string;
  model: string | null;
  error: string | null;
}

export interface LocalAIProvider {
  readonly id: string;
  isAvailable(): Promise<boolean>;
  status(): Promise<LocalAIStatus>;
}

/**
 * Optional local-model support.
 *
 * JobOS works fully without any AI configured — discovery, matching, and
 * tracking are entirely deterministic. This exists so a local Ollama install
 * can add optional analysis later, and it never contacts a remote provider:
 * the only endpoint it will talk to is a loopback address the user configured.
 */
export class OllamaProvider implements LocalAIProvider {
  readonly id = 'ollama';

  constructor(
    private readonly baseUrl: string,
    private readonly model: string,
    private readonly logger: Logger,
  ) {}

  async isAvailable(): Promise<boolean> {
    return (await this.status()).available;
  }

  async status(): Promise<LocalAIStatus> {
    if (!isLoopback(this.baseUrl)) {
      // Refuse anything that would send private data off the machine.
      return {
        available: false,
        provider: this.id,
        model: this.model,
        error: 'Only a local address (127.0.0.1 or localhost) is allowed for the AI provider.',
      };
    }

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 2500);
      const response = await fetch(new URL('/api/tags', this.baseUrl), {
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (!response.ok) {
        return {
          available: false,
          provider: this.id,
          model: this.model,
          error: `Ollama responded ${response.status}`,
        };
      }

      const body = (await response.json()) as { models?: { name?: string }[] };
      const models = (body.models ?? []).map((m) => m.name).filter((n): n is string => Boolean(n));
      const hasModel = models.some((n) => n === this.model || n.startsWith(`${this.model}:`));

      return {
        available: hasModel,
        provider: this.id,
        model: this.model,
        error: hasModel ? null : `Ollama is running but "${this.model}" is not installed.`,
      };
    } catch (err) {
      this.logger.debug('Ollama probe failed', { error: errorMessage(err) });
      return {
        available: false,
        provider: this.id,
        model: this.model,
        error: 'Ollama is not reachable. JobOS works fully without it.',
      };
    }
  }
}

export const disabledAIStatus: LocalAIStatus = {
  available: false,
  provider: 'none',
  model: null,
  error: null,
};

function isLoopback(baseUrl: string): boolean {
  try {
    const { hostname } = new URL(baseUrl);
    return (
      hostname === '127.0.0.1' ||
      hostname === 'localhost' ||
      hostname === '::1' ||
      hostname === '[::1]'
    );
  } catch {
    return false;
  }
}
