import type { BugCheck, ConsoleEntry, Locator, NetworkEntry } from '@probe/contract';

const MAX_LINE_LENGTH = 300;

/** Evidence as people read it: the requests and errors behind the checks, then what was on the page. */
export function describeEvidence(checks: BugCheck[], network: NetworkEntry[], errors: ConsoleEntry[]): string[] {
  const facts = checks.flatMap((check) => describeCheck(check, network));
  const recentErrors = errors.slice(-3).map((error) => error.message);
  const uniqueLines = new Set([...facts, ...recentErrors]);
  return [...uniqueLines].map((line) => line.slice(0, MAX_LINE_LENGTH));
}

function describeCheck(check: BugCheck, network: NetworkEntry[]): string[] {
  switch (check.type) {
    case 'requestCount':
    case 'requestStatus':
      return describeRequests(check, network);
    case 'textVisible':
      return [`page shows "${check.text}"`];
    case 'textAbsent':
      return [`page does not show "${check.text}"`];
    case 'urlMatches':
      return [`address matches ${check.pattern}`];
    case 'elementCovered':
      return [`${describeElement(check.target)} is covered by another element`];
    case 'elementState':
      return [`${describeElement(check.target)} is ${check.state}`];
    case 'elementText':
      return [`${describeElement(check.target)} reads "${check.equals ?? check.includes}"`];
    case 'elementCount':
      return [`${describeElement(check.target)} appears ${describeRange(check)} times`];
    case 'blankPage':
      return ['nothing is rendered on the page'];
    case 'horizontalOverflow':
      return ['page is wider than the screen'];
    case 'brokenImage':
      return [describeBrokenImage(check)];
    case 'consoleError':
      return [];
  }
}

function describeBrokenImage({ target, srcIncludes }: Extract<BugCheck, { type: 'brokenImage' }>) {
  const subject = target ? describeElement(target) : 'visible image';
  return srcIncludes ? `${subject} matching "${srcIncludes}" failed to load` : `${subject} failed to load`;
}

function describeRequests({ method, path }: { method: string; path: string }, network: NetworkEntry[]) {
  const pathPattern = wildcardToRegExp(path);
  return network
    .filter((request) => request.method === method.toUpperCase() && pathPattern.test(request.path))
    .slice(-4)
    .map((request) => `${request.method} ${request.path}  ${request.status ?? 'failed'}  ${request.durationMs} ms`);
}

function wildcardToRegExp(path: string) {
  const escapedLiterals = path.split('*').map((literal) => literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp('^' + escapedLiterals.join('[^/]+') + '$');
}

function describeElement({ name, role, css }: Locator) {
  return name ? `${role ?? 'element'} "${name}"` : (role ?? css ?? 'element');
}

function describeRange({ min, max }: { min?: number; max?: number }) {
  return min !== undefined ? 'at least ' + min : 'at most ' + max;
}
