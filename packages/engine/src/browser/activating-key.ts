const ACTIVATING_KEYS = ['Enter', 'NumpadEnter', '\r', '\n', 'Space', ' '];

/** True for keys that do what a click on the focused control does. The browser takes "Shift+Enter" in any order. */
export function isActivatingKey(key: string) {
  return key.split('+').some((part) => ACTIVATING_KEYS.includes(part));
}
