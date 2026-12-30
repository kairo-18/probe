// The name of the site in the first message of an encrypted connection. It is sent openly, so nothing is decrypted.
import { isIP } from 'node:net';

const HANDSHAKE = 22;
const CLIENT_HELLO = 1;
const SERVER_NAME = 0;
const MAX_HELLO_BYTES = 32 * 1024;

/** `undefined` while bytes are missing, `null` when there is no name. */
export function readTlsName(bytes: Buffer): string | null | undefined {
  if (bytes.length > MAX_HELLO_BYTES) return null;
  const message = joinRecords(bytes);
  if (!message) return message;
  if (message.length < 4) return undefined;
  if (message[0] !== CLIENT_HELLO) return null;
  const end = 4 + message.readUIntBE(1, 3);
  if (message.length < end) return undefined;
  try {
    return findName(message.subarray(4, end));
  } catch {
    return null; // a length that points outside the message
  }
}

/** A message can be split over several records. */
function joinRecords(bytes: Buffer): Buffer | null | undefined {
  const parts: Buffer[] = [];
  for (let offset = 0; offset < bytes.length;) {
    if (bytes[offset] !== HANDSHAKE) return parts.length ? Buffer.concat(parts) : null;
    if (bytes.length < offset + 5) break;
    const next = offset + 5 + bytes.readUInt16BE(offset + 3);
    parts.push(bytes.subarray(offset + 5, next));
    offset = next;
  }
  return parts.length ? Buffer.concat(parts) : undefined;
}

function findName(hello: Buffer) {
  let offset = 2 + 32; // version, random
  offset += 1 + hello.readUInt8(offset); // session
  offset += 2 + hello.readUInt16BE(offset); // ciphers
  offset += 1 + hello.readUInt8(offset); // compression
  if (offset >= hello.length) return null;
  const end = offset + 2 + hello.readUInt16BE(offset);
  offset += 2;
  while (offset + 4 <= end) {
    const [type, length] = [hello.readUInt16BE(offset), hello.readUInt16BE(offset + 2)];
    if (type === SERVER_NAME) return toHostName(hello.subarray(offset + 4, offset + 4 + length));
    offset += 4 + length;
  }
  return null;
}

/** After the length of the list: a type, a length and the name. */
function toHostName(list: Buffer) {
  const name = list.subarray(5, 5 + list.readUInt16BE(3)).toString('latin1');
  return isHostName(name) ? name.toLowerCase() : null;
}

/** Some services put a key or a user into the name. Such a part is long, or has digits in it. */
export const hideIdentifiers = (name: string) =>
  isIP(name)
    ? name
    : name
        .split('.')
        .map((part) =>
          part.length > 30 || (part.length > 16 && /\d/.test(part)) || /\d{10}/.test(part) ? '[token]' : part,
        )
        .join('.');

/** Apps choose these names, and Probe shows and stores them. */
export const isHostName = (name: string) => name.length <= 253 && /^[a-z0-9_-]+(\.[a-z0-9_-]+)*$/i.test(name);
