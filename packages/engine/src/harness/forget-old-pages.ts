/** The part of a harness message that matters here. */
interface HarnessMessage {
  role: string;
  content?: unknown;
}

/** PI has the text of a result in the message. OpenCode wraps it: as text, or as parts like those of PI. */
interface MessagePart {
  type: string;
  text?: string;
  result?: { type: string; value: unknown };
}

/**
 * Shortens the results of older tool calls before the harness sends the conversation to the model. All of it is read
 * again at every turn, and an old page is of no use: its refs are stale, and `read_page` shows what is there now. What
 * stays is the beginning, with the step number, the address and what the call led to.
 *
 * The results are shortened several at a time: between two rounds the conversation only grows, so the provider can
 * reuse what it has cached.
 *
 * PI and OpenCode run this inside their own process, from its source text: it must not use anything outside its body.
 */
export function forgetOldPages<Message extends HarnessMessage>(messages: Message[]): Message[] {
  const KEPT_RESULTS = 6;
  const RESULTS_PER_ROUND = 6;
  const SHORT_LENGTH = 400;
  const isResult = ({ role }: HarnessMessage) => role === 'toolResult' || role === 'tool';

  const shortenText = (text: string) => {
    if (text.length <= SHORT_LENGTH) return text;
    const openMatch = /<untrusted-(\w+)>/.exec(text);
    if (!openMatch) return text.slice(0, SHORT_LENGTH) + '\n[older page left out]\n';
    const openEnd = openMatch.index + openMatch[0].length;
    const cutAt = Math.max(SHORT_LENGTH, openEnd);
    return text.slice(0, cutAt) + `\n[older page left out]\n</untrusted-${openMatch[1]}>`;
  };
  const shortenPart = (part: MessagePart): MessagePart => {
    if (part.type === 'text' && part.text) return { ...part, text: shortenText(part.text) };
    if (part.type !== 'tool-result' || !part.result) return part;
    const { value } = part.result;
    if (typeof value === 'string') return { ...part, result: { ...part.result, value: shortenText(value) } };
    return Array.isArray(value) ? { ...part, result: { ...part.result, value: value.map(shortenPart) } } : part;
  };

  const rounds = Math.floor((messages.filter(isResult).length - KEPT_RESULTS) / RESULTS_PER_ROUND);
  let resultsToShorten = Math.max(0, rounds * RESULTS_PER_ROUND);
  return messages.map((message) => {
    if (!isResult(message) || resultsToShorten-- <= 0 || !Array.isArray(message.content)) return message;
    return { ...message, content: message.content.map(shortenPart) };
  });
}
