import { CARD_NUMBER_CANDIDATE, isSecretCardNumber } from './card-numbers.ts';

const MASKED = '[masked]';
const CREDENTIAL_HEADERS = /\b(authorization|cookie)(["']?\s*[:=]\s*["']?)[^"'\n&,}]+/gi;
const CREDENTIAL_FIELDS = /(password|passwd|authorization|cookie)(["']?\s*[:=]\s*["']?)[^"'\n&,}]+/gi;

/** Removes secrets from anything that is stored or shown to a model. */
export class SecretMask {
  /** Values typed during the session that must never appear again, such as passwords. */
  readonly secretValues = new Set<string>();
  readonly enabled: boolean;

  /** Disabled = the "Hide passwords and card numbers" setting is off. Credentials in headers are still removed. */
  constructor(enabled = true) {
    this.enabled = enabled;
  }

  maskText(text: string) {
    if (!this.enabled) return text.replace(CREDENTIAL_HEADERS, `$1$2${MASKED}`);
    return this.maskSecretValues(text)
      .replace(CARD_NUMBER_CANDIDATE, (candidate) => (isSecretCardNumber(candidate) ? MASKED : candidate))
      .replace(CREDENTIAL_FIELDS, `$1$2${MASKED}`);
  }

  /** Returns a copy with every string in it masked. */
  maskDeep<T>(value: T): T {
    return JSON.parse(JSON.stringify(value, (_, item) => (typeof item === 'string' ? this.maskText(item) : item)));
  }

  private maskSecretValues(text: string) {
    let masked = text;
    for (const secret of this.secretValues) {
      if (!secret) continue;
      const urlEncoded = encodeURIComponent(secret.toWellFormed());
      const formEncoded = urlEncoded.replaceAll('%20', '+');
      masked = masked.replaceAll(secret, MASKED).replaceAll(urlEncoded, MASKED).replaceAll(formEncoded, MASKED);
    }
    return masked;
  }
}
