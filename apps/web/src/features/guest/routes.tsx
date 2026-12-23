import { Route } from 'react-router';
import { GuestClassroomPage } from './pages/guest-classroom-page';
import { GuestJoinPage } from './pages/guest-join-page';
import { GuestLandingPage } from './pages/guest-landing-page';
import { GuestWaitingPage } from './pages/guest-waiting-page';

/** Public local-network guest entry routes (UI01, UI12, UI31, UI13). */
export const guestRoutes = (
  <>
    <Route element={<GuestLandingPage />} path="/" />
    <Route element={<GuestJoinPage />} path="/join" />
    <Route element={<GuestWaitingPage />} path="/join/:classroomId/waiting" />
    <Route element={<GuestClassroomPage />} path="/join/:classroomId/class" />
  </>
);
