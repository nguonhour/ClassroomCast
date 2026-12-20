/**
 * The Express `trust proxy` value for the `TRUST_PROXY` setting.
 *
 * `loopback` trusts `X-Forwarded-For` only on requests that arrive from
 * 127.0.0.0/8 or ::1, which is the development Nginx on host networking.
 * Anything else, including an unset value, trusts no proxy: `req.ip` is then
 * the socket address and forwarded headers are ignored.
 */
export function trustProxySetting(
  value: string | undefined,
): false | 'loopback' {
  return value === 'loopback' ? 'loopback' : false;
}
