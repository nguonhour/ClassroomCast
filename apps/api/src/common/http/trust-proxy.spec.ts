import { trustProxySetting } from './trust-proxy';

describe('trustProxySetting', () => {
  it('trusts no proxy when TRUST_PROXY is unset or false', () => {
    expect(trustProxySetting(undefined)).toBe(false);
    expect(trustProxySetting('false')).toBe(false);
  });

  it('trusts only loopback when TRUST_PROXY is loopback', () => {
    expect(trustProxySetting('loopback')).toBe('loopback');
  });

  it('never widens trust for any other value', () => {
    for (const value of ['true', '1', 'Loopback', '0.0.0.0/0', '', ' ']) {
      expect(trustProxySetting(value)).toBe(false);
    }
  });
});
