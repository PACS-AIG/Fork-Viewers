import { installUncaughtErrorReporting } from './errorReporting';

// The toast's words come from ui-next's errorText; the rest of ui-next (its
// components and styles) is not needed here.
jest.mock('@ohif/ui-next', () =>
  require('../../../ui-next/src/components/Errorboundary/errorText')
);

function reporter() {
  const listeners = {};
  const notify = jest.fn();
  let time = 0;
  installUncaughtErrorReporting({
    notify,
    target: {
      addEventListener: (type, listener) => (listeners[type] = listener),
      removeEventListener: () => undefined,
    },
    now: () => (time += 60_000), // past every quiet window
  });
  const reject = reason =>
    listeners.unhandledrejection({ reason, preventDefault: () => undefined });
  return { notify, reject };
}

/** What a failed XMLHttpRequest looks like: by default DONE with no response. */
const request = fields => ({
  readyState: 4,
  status: 0,
  statusText: '',
  responseType: '',
  responseURL: '',
  ...fields,
});

describe('installUncaughtErrorReporting', () => {
  let consoleError;
  beforeEach(() => {
    consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => consoleError.mockRestore());

  it('names an image request that got no response (Cornerstone rejects with the request)', () => {
    const { notify, reject } = reporter();
    reject(request({ responseType: 'arraybuffer' })); // net::ERR_HTTP2_PROTOCOL_ERROR and the like
    expect(notify).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Something went wrong',
        message: 'Image request failed: no response from the server (network error)',
      })
    );
  });

  it('names a request the server answered with an error status', () => {
    const { notify, reject } = reporter();
    reject(request({ status: 503, statusText: 'Service Unavailable' }));
    expect(notify.mock.calls[0][0].message).toBe(
      'Server request failed: HTTP 503 Service Unavailable'
    );
  });

  it('reads the request an error carries', () => {
    const { notify, reject } = reporter();
    const request404 = request({ responseType: 'arraybuffer', status: 404 });
    reject(Object.assign(new Error('request failed'), { request: request404 }));
    expect(notify.mock.calls[0][0].message).toBe('Image request failed: HTTP 404');
  });

  it('logs a cancelled request without a toast', () => {
    const { notify, reject } = reporter();
    reject(request({ readyState: 0, responseType: 'arraybuffer' })); // what abort() leaves
    expect(notify).not.toHaveBeenCalled();
    expect(consoleError).toHaveBeenCalledTimes(1);
  });

  it('recognises a real XMLHttpRequest', () => {
    const { notify, reject } = reporter();
    reject(new XMLHttpRequest()); // never sent: UNSENT, as abort() leaves one
    expect(notify).not.toHaveBeenCalled();
  });

  it('still names an error by its own words, and another value by its type and keys', () => {
    const { notify, reject } = reporter();
    reject(new TypeError('x is undefined'));
    reject({ a: 1, b: 2 });
    expect(notify.mock.calls.map(([toast]) => toast.message)).toEqual([
      'TypeError: x is undefined',
      '[object Object] with keys {a, b}',
    ]);
  });
});
