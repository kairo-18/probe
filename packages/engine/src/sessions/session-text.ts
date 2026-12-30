import type { ProbeEvent, SessionSummary } from '@probe/contract';
import { maskTypedSecrets, maskUserText } from '../safety/user-text-secrets.ts';
import type { Store } from '../storage/store.ts';

/**
 * Keeps passwords out of the stored text of a session: instructions, name, steering notes and remarks.
 * Shared by its testers, because a password that one of them types may be in a note to another.
 */
export class SessionText {
  private readonly session: SessionSummary;
  private readonly store: Store;
  private readonly typedSecrets = new Set<string>();

  constructor(session: SessionSummary, store: Store) {
    this.session = session;
    this.store = store;
  }

  /** What may be stored of something the user wrote. */
  mask(text: string) {
    return this.maskTyped(maskUserText(text));
  }

  /** Removes a value from what is already stored: only now is it known to be a password. */
  forgetSecret(secret: string) {
    if (!secret.trim() || this.typedSecrets.has(secret)) return;
    this.typedSecrets.add(secret);
    this.cleanSession();
    this.cleanSteerNotes();
    this.cleanRemarks();
  }

  /** Only what testers typed. For text of the page, where the patterns for user text would hide too much. */
  maskTyped(text: string) {
    return maskTypedSecrets(text, this.typedSecrets);
  }

  private cleanSession() {
    const { session, store } = this;
    const instructions = this.maskTyped(session.instructions);
    const name = this.maskTyped(session.name);
    let didChange = instructions !== session.instructions || name !== session.name;
    if (instructions !== session.instructions) session.instructions = instructions;
    if (name !== session.name) session.name = name;
    for (const tester of session.testers) {
      if (!tester.task) continue;
      const cleanedTask = this.maskTyped(tester.task);
      if (cleanedTask !== tester.task) {
        tester.task = cleanedTask;
        didChange = true;
      }
    }
    if (didChange) store.saveSession(session);
  }

  private cleanSteerNotes() {
    const { session, store } = this;
    for (const note of store.list('steers', session.id)) {
      const text = this.maskTyped(note.text);
      if (text !== note.text) store.saveSteerNote(session.id, { ...note, text });
    }
  }

  /** A tester may say what it is about to type. */
  private cleanRemarks() {
    const { session, store } = this;
    for (const event of store.list('events', session.id)) {
      if (event.tool.name !== 'note') continue;
      const { target, detail, tool } = event;
      const cleaned: ProbeEvent = { ...event, ...this.maskStrings({ target, detail, tool }) };
      if (JSON.stringify(cleaned) !== JSON.stringify(event)) store.saveEvent(session.id, cleaned);
    }
  }

  private maskStrings<Value>(value: Value): Value {
    return JSON.parse(JSON.stringify(value, (_, item) => (typeof item === 'string' ? this.maskTyped(item) : item)));
  }
}
