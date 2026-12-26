import { CARD_NUMBER_CANDIDATE, isSecretCardNumber } from './card-numbers.ts';

const MASKED = '[masked]';
const CREDENTIAL_HEADERS = /\b(authorization|cookie)(["']?\s*[:=]\s*["']?)[^"'\n&,}]+/gi;
const CREDENTIAL_FIELDS = /(password|passwd|authorization|cookie)(["']?\s*[:=]\s*["']?)[^"'\n&,}]+/gi;

/** For text where "password:" may be followed by a sentence, which `SecretMask` would remove as a whole. */
export function maskHeadersAndCards(text: string) {
  return maskCards(text).replace(CREDENTIAL_HEADERS, `$1$2${MASKED}`);
}

function maskCards(text: string) {
  return text.replace(CARD_NUMBER_CANDIDATE, (candidate) => (isSecretCardNumber(candidate) ? MASKED : candidate));
}

/** Removes secrets from anything that is stored or shown to a model. */
export class SecretMask {
  /** Values typed during the session that must never appear again, such as passwords. */
  readonly secretValues = new Set<string>();
  readonly enabled: boolean;
  private readonly onNewSecret?: (secret: string) => void;

  /** Disabled = the "Hide passwords and card numbers" setting is off. Credentials in headers are still removed. */
  constructor(enabled = true, onNewSecret?: (secret: string) => void) {
    this.enabled = enabled;
    this.onNewSecret = onNewSecret;
  }

  addSecret(secret: string) {
    if (this.secretValues.has(secret)) return;
    this.secretValues.add(secret);
    this.onNewSecret?.(secret);
  }

  maskText(text: string) {
    if (!this.enabled) return text.replace(CREDENTIAL_HEADERS, `$1$2${MASKED}`);
    return maskCards(this.maskSecretValues(text)).replace(CREDENTIAL_FIELDS, `$1$2${MASKED}`);
  }

  /** Returns a copy with every string in it masked. */
  maskDeep<T>(value: T): T {
    return JSON.parse(JSON.stringify(value, (_, item) => (typeof item === 'string' ? this.maskText(item) : item)));
  }

  /** Only the values typed so far, also inside a URL or a longer word. */
  maskSecretValues(text: string) {
    if (!this.enabled) return text;
    let masked = text;
    const longestFirst = [...this.secretValues].toSorted((first, second) => second.length - first.length);
    for (const secret of longestFirst) {
      if (!secret) continue;
      const urlEncoded = encodeURIComponent(secret.toWellFormed());
      const formEncoded = urlEncoded.replaceAll('%20', '+');
      masked = masked.replaceAll(secret, MASKED).replaceAll(urlEncoded, MASKED).replaceAll(formEncoded, MASKED);
    }
    return masked;
  }
}
