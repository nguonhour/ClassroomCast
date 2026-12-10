/**
 * English UI strings for ClassroomCast.
 *
 * Every visible string in the web app lives here (keyed by ID) so Khmer can
 * be added later without hunting through JSX components.
 * Rules: sentence case, verb buttons, exact SKILL.md §4 status labels,
 * and plain words on teacher/student screens (no DB/SFU/policy jargon).
 */
export const en = {
  brand: {
    name: 'ClassroomCast',
    localHostFallback: 'local network',
  },
  common: {
    close: 'Close',
    cancel: 'Cancel',
    tryAgain: 'Try again',
    menu: 'Menu',
    closeMenu: 'Close menu',
    skipToContent: 'Skip to main content',
    loading: 'Loading…',
  },
  nav: {
    teacherLabel: 'Teacher navigation',
    myClasses: 'My classes',
    liveClass: 'Live class',
    participants: 'Participants',
    websiteRestrictions: 'Website restrictions',
    classHistory: 'Class history',
    systemStatus: 'System status',
    signOut: 'Sign out',
    guestRole: 'Not signed in',
    guestName: 'Staff preview',
    comingSoonBadge: 'Soon',
  },
  status: {
    class: {
      created: 'Created — not started',
      open: 'Class open',
      ending: 'Ending…',
      ended: 'Class ended',
      cleanupUnresolved: 'Class ending — cleanup unresolved',
    },
    sharing: {
      notSharing: 'Not sharing',
      starting: 'Starting…',
      live: 'Live',
      paused: 'Paused',
      stopping: 'Stopping…',
      stopped: 'Stopped',
      problem: 'Sharing problem',
    },
    student: {
      waiting: 'Waiting',
      inClass: 'In class',
      reconnecting: 'Reconnecting…',
      rejected: 'Rejected',
      removed: 'Removed',
      blocked: 'Blocked',
    },
    network: {
      noRestrictions: 'No restrictions',
      applying: 'Applying restrictions…',
      verified: 'Restrictions verified',
      checkFailed: 'Check failed',
      restoring: 'Restoring…',
      restored: 'Restored · verified',
      restoreFailed: 'Restore failed (keeps retrying)',
    },
    service: {
      notChecked: 'Not checked',
      checking: 'Checking…',
      running: 'Running',
      down: 'Down',
      ready: 'All services running',
      degraded: 'Some services need attention',
    },
  },
  home: {
    eyebrow: 'Local setup · ready for development',
    title: 'Is everything here working?',
    subtitle:
      'The shared layout and design system are ready. Classroom and sign-in screens come next.',
    checkSectionEyebrow: 'Local server check',
    checkSectionTitle: 'Service availability',
    checkButton: 'Check services',
    checkingButton: 'Checking…',
    apiAddressLabel: 'Local server',
    apiNotConfigured: 'Not configured in apps/web/.env',
    mediaAddressLabel: 'Media server',
    mediaNotConfigured: 'Not configured in apps/web/.env',
    lastCheckedIdle: 'Click Check services to test the local stack.',
    apiUnreachableTitle: 'Can’t reach the local server',
    apiUnreachableHint: 'Start Docker and the API server, then check again.',
    services: {
      database: {
        name: 'Database',
        upNote: 'Responding normally.',
        downNote: 'Not responding. Check that PostgreSQL is running in Docker.',
        idleNote: 'Waiting for first check.',
      },
      redis: {
        name: 'Live state cache',
        upNote: 'Responding normally.',
        downNote: 'Not responding. Check that Redis is running in Docker.',
        idleNote: 'Waiting for first check.',
      },
      livekit: {
        name: 'Media server',
        upNote: 'Signaling endpoint reachable.',
        downNote:
          'Not responding. Screen sharing won’t work until LiveKit is running.',
        idleNote: 'Waiting for first check.',
      },
    },
    nextStepsEyebrow: 'Next up',
    nextStepsTitle: 'Planned screens in this workspace',
    nextStepsNote:
      'Running services is not the same as tested capacity. Target class size is planned for 50–150 students once load tests run.',
    nextSteps: {
      auth: 'Staff sign-in, role navigation, and protected routes (T128–T136)',
      classrooms:
        'Teacher dashboard, create class, join code, and QR (T137–T152)',
      waitingRoom:
        'Waiting room approvals and screen capture preview (T153–T158)',
    },
  },
  notFound: {
    eyebrow: 'Page not found',
    title: 'We couldn’t find that page',
    description: 'Check the address or go back to the home screen to continue.',
    returnHome: 'Go to home',
  },
} as const;
