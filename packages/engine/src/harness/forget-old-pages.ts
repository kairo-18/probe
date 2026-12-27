/** The part of a PI message that matters here. */
interface HarnessMessage {
  role: string;
  content?: unknown;
}

/**
 * Shortens the results of older tool calls before PI sends the conversation to the model. All of it is read again at
 * every turn, and an old page is of no use: its refs are stale, and `read_page` shows what is there now. What stays is
 * the beginning, with the step number, the address and what the call led to.
 *
 * The results are shortened several at a time: between two rounds the conversation only grows, so the provider can
 * reuse what it has cached.
 *
 * PI runs this inside its own process, from its source text: it must not use anything outside its own body.
 */
export function forgetOldPages<Message extends HarnessMessage>(messages: Message[]): Message[] {
  const KEPT_RESULTS = 6;
  const RESULTS_PER_ROUND = 6;
  const SHORT_LENGTH = 400;
  const resultCount = messages.filter((message) => message.role === 'toolResult').length;
  const rounds = Math.floor((resultCount - KEPT_RESULTS) / RESULTS_PER_ROUND);
  let resultsToShorten = Math.max(0, rounds * RESULTS_PER_ROUND);
  return messages.map((message) => {
    if (message.role !== 'toolResult' || resultsToShorten-- <= 0 || !Array.isArray(message.content)) return message;
    const content = message.content.map((part: { type: string; text?: string }) => {
      if (part.type !== 'text' || !part.text || part.text.length <= SHORT_LENGTH) return part;
      const closingTag = /<\/untrusted-\w+>\s*$/.exec(part.text)?.[0] ?? '';
      return { ...part, text: part.text.slice(0, SHORT_LENGTH) + '\n[older page left out]\n' + closingTag };
    });
    return { ...message, content };
  });
}
