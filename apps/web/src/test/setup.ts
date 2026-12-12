import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, beforeEach } from 'vitest';

const nativeLocks = Object.getOwnPropertyDescriptor(navigator, 'locks');

beforeEach(() => {
  Object.defineProperty(window.navigator, 'locks', {
    configurable: true,
    value: {
      request: (
        _name: string,
        callback: (lock: Lock | null) => Promise<unknown>,
      ) => Promise.resolve(callback(null)),
    },
  });
});

afterEach(() => {
  cleanup();
  if (nativeLocks) {
    Object.defineProperty(window.navigator, 'locks', nativeLocks);
  } else {
    Reflect.deleteProperty(window.navigator, 'locks');
  }
});
