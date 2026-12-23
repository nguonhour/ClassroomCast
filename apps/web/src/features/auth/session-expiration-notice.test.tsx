import { fireEvent, render, screen, act } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StaffAuthMetadata, StaffUser } from '@classroomcast/shared';

const { useAuthMock, serverTimeMock } = vi.hoisted(() => ({
  useAuthMock: vi.fn(),
  serverTimeMock: vi.fn(),
}));

vi.mock('./auth-context', () => ({ useAuth: useAuthMock }));
vi.mock('@/shared/lib/api-client', () => ({
  getEstimatedStaffServerTime: serverTimeMock,
}));

import { SessionExpirationNotice } from './components/session-expiration-notice';

const user: StaffUser = {
  id: '00000000-0000-4000-8000-000000000001',
  username: 'teacher',
  fullName: 'Test Teacher',
  roles: ['TCH'],
};

function LocationProbe() {
  const location = useLocation();
  return (
    <output data-testid="location">
      {JSON.stringify({
        pathname: location.pathname,
        from: location.state?.from?.pathname,
        reauthenticate: location.state?.reauthenticate,
      })}
    </output>
  );
}

function renderNotice(sessionExpiresAt: string) {
  const metadata: StaffAuthMetadata = {
    accessExpiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
    sessionExpiresAt,
    serverTime: new Date(Date.now()).toISOString(),
  };
  useAuthMock.mockReturnValue({
    metadata,
    user,
    logoutPending: false,
  });
  return render(
    <MemoryRouter initialEntries={['/teacher/classes/class-id/live']}>
      <SessionExpirationNotice />
      <LocationProbe />
    </MemoryRouter>,
  );
}

describe('SessionExpirationNotice', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-12T12:00:00.000Z'));
    serverTimeMock.mockImplementation(() => Date.now());
    useAuthMock.mockReset();
  });

  it('shows a five-minute countdown and returns to the current route for reauthentication', () => {
    renderNotice(new Date(Date.now() + 4 * 60_000 + 59_000).toISOString());

    expect(screen.getByText(/This session ends in 4:59\./)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Sign in again' }));

    expect(screen.getByTestId('location')).toHaveTextContent(
      JSON.stringify({
        pathname: '/login',
        from: '/teacher/classes/class-id/live',
        reauthenticate: true,
      }),
    );
  });

  it('recomputes the remaining time after a timer tick', () => {
    renderNotice(new Date(Date.now() + 4 * 60_000 + 59_000).toISOString());
    expect(screen.getByText(/This session ends in 4:59\./)).toBeInTheDocument();

    act(() => vi.advanceTimersByTime(1000));

    expect(screen.getByText(/This session ends in 4:58\./)).toBeInTheDocument();
  });

  it('does not warn when the session is outside the warning window', () => {
    renderNotice(new Date(Date.now() + 5 * 60_000 + 1).toISOString());

    expect(
      screen.queryByRole('region', { name: 'Your sign-in is ending soon' }),
    ).not.toBeInTheDocument();
  });
});
