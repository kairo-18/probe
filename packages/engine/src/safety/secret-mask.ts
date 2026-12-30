import { CARD_NUMBER_CANDIDATE, isSecretCardNumber } from './card-numbers.ts';

const MASKED = '[masked]';
const CREDENTIAL_HEADER_LINES = /(^|\n)([ \t]*(?:authorization|set-cookie|cookie)\s*:\s*)[^\n]+/gi;
const CREDENTIAL_QUOTED =
  /(password|passwd|authorization|set-cookie|cookie)(["']?\s*[:=]\s*)(["'])(?:\\.|(?!\3)[^\n])*\3/gi;
const CREDENTIAL_HEADERS = /\b(authorization|set-cookie|cookie)(["']?\s*[:=]\s*["']?)[^"'\n&,}]+/gi;
const CREDENTIAL_FIELDS = /(password|passwd|authorization|set-cookie|cookie)(["']?\s*[:=]\s*["']?)[^"'\n&,}]+/gi;

/** For text where "password:" may be followed by a sentence, which `SecretMask` would remove as a whole. */
export function maskHeadersAndCards(text: string) {
  return maskHeaderValues(maskCards(text));
}

function maskHeaderValues(text: string) {
  return text.replace(CREDENTIAL_HEADER_LINES, `$1$2${MASKED}`).replace(CREDENTIAL_HEADERS, `$1$2${MASKED}`);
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
    if (!this.enabled) return maskHeaderValues(text);
    return maskCards(this.maskSecretValues(text))
      .replace(CREDENTIAL_HEADER_LINES, `$1$2${MASKED}`)
      .replace(CREDENTIAL_QUOTED, `$1$2$3${MASKED}$3`)
      .replace(CREDENTIAL_FIELDS, `$1$2${MASKED}`);
  }

  /** Returns a copy with every string in it masked. */
  maskDeep<T>(value: T): T {
    return JSON.parse(JSON.stringify(value, (_, item) => (typeof item === 'string' ? this.maskText(item) : item)));
  }

  /** Only the values typed so far, also inside a URL, JSON string or a longer word. */
  maskSecretValues(text: string) {
    if (!this.enabled) return text;
    let masked = text;
    const longestFirst = [...this.secretValues].toSorted((first, second) => second.length - first.length);
    for (const secret of longestFirst) {
      if (!secret) continue;
      for (const variant of secretVariants(secret)) masked = masked.replaceAll(variant, MASKED);
    }
    return masked;
  }
}

function secretVariants(secret: string) {
  const urlEncoded = encodeURIComponent(secret.toWellFormed());
  const urlLower = urlEncoded.replace(/%[0-9A-F]{2}/g, (hex) => hex.toLowerCase());
  const formEncoded = urlEncoded.replaceAll('%20', '+');
  const formLower = urlLower.replaceAll('%20', '+');
  const jsonEscaped = JSON.stringify(secret).slice(1, -1);
  return [...new Set([secret, jsonEscaped, urlEncoded, urlLower, formEncoded, formLower])].filter(Boolean);
}
