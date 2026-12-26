/** Returns a function that takes chunks of text and calls back once per complete line. Splits on "\n" only. */
export function createLineSplitter(onLine: (line: string) => void) {
  let incompleteLine = '';
  return (chunk: string) => {
    const lines = (incompleteLine + chunk).split('\n');
    incompleteLine = lines.pop()!;
    for (const line of lines) onLine(line);
  };
}
