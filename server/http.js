/** An error that is safe to show to the client (message included). */
export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
  }
}

/**
 * Express 4 does not catch rejected promises from async handlers: an
 * unhandled rejection would leave the request unanswered and kill the
 * process. Every async route goes through this wrapper.
 */
export const asyncHandler = (fn) => (req, res, next) => {
  Promise.resolve(fn(req, res, next)).catch(next);
};
