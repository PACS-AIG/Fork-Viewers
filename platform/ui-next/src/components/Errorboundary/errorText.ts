/**
 * pacsai: the words for an error the viewer contained (22 Oct 2026): the one
 * line a toast shows (the page's error reporter, platform/app's
 * utils/errorReporting.ts) and the Details of a RenderErrorCard. They are the
 * error's own message and stack; a failed request (an XMLHttpRequest, bare or
 * carried as an error's `request`) is told by what it asked for and how it
 * failed; any other thrown value that is not an error is named by its type and
 * keys. Never a value: no URL either, whose query could carry a token.
 */

const SUMMARY_MAX = 200;
const DETAILS_MAX = 4000;
const KEYS_MAX = 8;

type ErrorLike = { name?: unknown; message?: unknown; stack?: unknown };

const isErrorLike = (value: unknown): value is ErrorLike =>
  !!value && typeof value === 'object' && 'message' in value;

const capped = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

/** A value that is not an error: a string as it is, an object by its type and keys. */
const named = (value: unknown): string => {
  if (typeof value === 'string') {
    return value;
  }
  if (!value || typeof value !== 'object') {
    return String(value);
  }
  const keys = Object.keys(value);
  const shownKeys = keys.slice(0, KEYS_MAX).join(', ') + (keys.length > KEYS_MAX ? ', …' : '');
  return `${Object.prototype.toString.call(value)} with keys {${shownKeys}}`;
};

const headOf = (error: ErrorLike) => `${String(error.name || 'Error')}: ${String(error.message)}`;

type RequestLike = {
  readyState: number;
  status: number;
  statusText?: string;
  responseType?: string;
};

const isRequestLike = (value: unknown): value is RequestLike =>
  !!value &&
  typeof value === 'object' &&
  typeof (value as RequestLike).readyState === 'number' &&
  typeof (value as RequestLike).status === 'number' &&
  'responseURL' in value;

/**
 * The XMLHttpRequest a value is, or carries as `request`. Cornerstone's image
 * loader rejects with the bare request; its errorInterceptor's error and
 * dicomweb-client's carry it.
 */
const failedRequestOf = (value: unknown): RequestLike | undefined => {
  if (isRequestLike(value)) {
    return value;
  }
  const request =
    value && typeof value === 'object' ? (value as { request?: unknown }).request : undefined;
  return isRequestLike(request) ? request : undefined;
};

/** A request abort() ended: it is left UNSENT (readyState 0), a network error leaves it DONE. */
const wasCancelled = (request: RequestLike) => request.status === 0 && request.readyState === 0;

/**
 * "Image request failed: no response from the server (network error)".
 * Binary responses are what the image loader asks for (frames, bulk data).
 */
const requestText = (request: RequestLike): string => {
  const what = request.responseType === 'arraybuffer' ? 'Image request' : 'Server request';
  if (wasCancelled(request)) {
    return `${what} cancelled`;
  }
  if (request.status === 0) {
    return `${what} failed: no response from the server (network error)`;
  }
  const statusText = request.statusText ? ` ${request.statusText}` : '';
  return `${what} failed: HTTP ${request.status}${statusText}`;
};

/** Whether the value is a request that was cancelled, which is no error to show. Never throws. */
export function isCancelledRequest(error: unknown): boolean {
  try {
    const request = failedRequestOf(error);
    return !!request && wasCancelled(request);
  } catch (_) {
    return false;
  }
}

/** One line, "Name: message" (or the value named), at most 200 characters. Never throws. */
export function errorSummary(error: unknown): string {
  try {
    const request = failedRequestOf(error);
    const text = request ? requestText(request) : isErrorLike(error) ? headOf(error) : named(error);
    return capped(text.split('\n')[0].trim() || 'Unknown error', SUMMARY_MAX);
  } catch (_) {
    return 'Unknown error';
  }
}

/** The whole message and the stack, for a Details toggle. Never throws. */
export function describeError(error: unknown): string {
  try {
    const request = failedRequestOf(error);
    if (request) {
      return requestText(request);
    }
    if (!isErrorLike(error)) {
      return capped(named(error), DETAILS_MAX);
    }
    const head = headOf(error);
    const stack = typeof error.stack === 'string' ? error.stack : '';
    // V8's stack starts with that same head; Firefox's and Safari's are frames only.
    const frames = stack.startsWith(head) ? stack.slice(head.length).replace(/^\n/, '') : stack;
    return capped(frames ? `${head}\n${frames}` : head, DETAILS_MAX);
  } catch (_) {
    return 'Unknown error';
  }
}
