import { Route, Routes } from 'react-router';
import { authRoutes } from '@/features/auth/routes';
import { classroomRoutes } from '@/features/classroom/routes';
import { guestRoutes } from '@/features/guest/routes';
import { NotFoundPage } from '@/features/not-found/pages/not-found-page';

export function AppRouter() {
  return (
    <Routes>
      {guestRoutes}
      {authRoutes}
      {classroomRoutes}
      <Route element={<NotFoundPage />} path="*" />
    </Routes>
  );
}
