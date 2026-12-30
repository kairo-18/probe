const SIGN_OUT_NAME = /\b(?:log|sign)(?:ging|ing)?[ -]?(?:out|off)\b/i;
const SIGN_OUT_PATH = /\/(?:log|sign)[-_]?(?:out|off)(?=[/?#.]|$)/i;

/** True when a control, or the address it leads to, ends the sign-in. */
export function isSignOut(controlName: string, address = '') {
  return SIGN_OUT_NAME.test(controlName) || SIGN_OUT_PATH.test(decodeAddress(address));
}

function decodeAddress(address: string) {
  return address.replace(/%[0-9a-f]{2}/gi, (escape) => {
    try {
      return decodeURIComponent(escape);
    } catch {
      return escape;
    }
  });
}
