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
    backToHome: 'Back to home',
  },
  roles: {
    TCH: {
      code: 'TCH',
      name: 'Teacher',
      portalTitle: 'Teacher',
      portalDescription:
        'Run your own classes: share your screen, admit students, and manage your classroom.',
      openPortal: 'Open teacher portal',
      unassigned:
        'You don’t have the Teacher role. A system administrator can assign it.',
    },
    SYS: {
      code: 'SYS',
      name: 'System administrator',
      portalTitle: 'System administrator',
      portalDescription:
        'Staff accounts, roles, application settings, restriction profiles and the audit log.',
      openPortal: 'Open system administrator portal',
      unassigned:
        'You don’t have the System administrator role. Another system administrator can assign it.',
    },
    NET: {
      code: 'NET',
      name: 'Network administrator',
      portalTitle: 'Network administrator',
      portalDescription:
        'Assigned classroom kits: readiness checks, applying and verifying restrictions, diagnostics and recovery.',
      openPortal: 'Open network administrator portal',
      unassigned:
        'You don’t have the Network administrator role. A system administrator can assign it.',
    },
  },
  nav: {
    teacherLabel: 'Teacher navigation',
    sysLabel: 'System administration',
    netLabel: 'Network administration',
    myClasses: 'My classes',
    liveClass: 'Live class',
    participants: 'Participants',
    websiteRestrictions: 'Website restrictions',
    classHistory: 'Class history',
    sysDashboard: 'Dashboard',
    staffAccounts: 'Staff accounts',
    restrictionProfiles: 'Restriction profiles',
    appSettings: 'Application settings',
    auditLog: 'Audit log',
    netDashboard: 'Network dashboard',
    applyAndVerify: 'Apply and verify',
    diagnosticsAndRecovery: 'Diagnostics and recovery',
    networkScopes: 'Network scopes',
    systemStatus: 'System status',
    switchPortal: 'Switch portal',
    signOut: 'Sign out',
    signingOut: 'Signing out…',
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
  landing: {
    networkChip: 'Connected to the classroom network',
    headline: 'Watch your teacher’s screen, right here.',
    description:
      'This page comes from the ClassroomCast kit in your classroom, not the internet. You don’t need an account — just the class code on the board.',
    joinButton: 'Join a class',
    qrButton: 'I scanned a QR code',
    goodToKnowTitle: 'Good to know',
    goodToKnowItems: [
      'Your name is only shown to your teacher, for this class.',
      'ClassroomCast doesn’t record the lesson and doesn’t keep your browsing history.',
      'While a class is on, some websites may be blocked on this Wi-Fi. That’s set by your school, not by this page.',
      'There’s no internet here — that’s expected.',
    ],
    staffPrompt: 'Teacher or IT staff?',
    staffSignInLink: 'Staff sign in',
    staffSignedInPrompt: 'Signed in as',
    staffOpenPortalLink: 'Open your workspace',
  },
  guestJoin: {
    eyebrow: 'Student join',
    title: 'Join a class',
    qrNote:
      'QR code join links open straight into the class code form once the student join screen is connected.',
    description:
      'The student class-code entry screen is being built next. Students join as guests — no account needed.',
    staffLink: 'Staff sign in',
  },
  login: {
    aboutLabel: 'About ClassroomCast',
    heroTitleLine1: 'Teach to the back row.',
    heroTitleLine2: 'No internet required.',
    heroDescription:
      'Share your screen and sound with your whole class over your portable classroom network — and keep the lesson focused with restrictions your IT team has approved.',
    heroPoints: [
      'Runs on your portable network — no internet needed',
      'Students join in the browser as guests. No accounts.',
      'Restrictions are checked before they count, and restored after',
    ],
    localServerLabel: 'Local server',
    cardTitle: 'Staff sign in',
    cardSubtitle:
      'For teachers, system administrators and network administrators.',
    usernameLabel: 'Username or email',
    passwordLabel: 'Password',
    showPassword: 'Show',
    hidePassword: 'Hide',
    submitButton: 'Sign in',
    submittingButton: 'Signing in…',
    usernameRequired: 'Enter your username or email.',
    passwordRequired: 'Enter your password.',
    expiredTitle: 'Your session ended.',
    expiredBody:
      'Sign in again to carry on. Nothing in your class was changed.',
    invalidTitle: 'Username or password is wrong.',
    invalidBody:
      'Check both and try again. If you’ve forgotten your password, ask your system administrator to reset it.',
    rateLimitedTitle: 'Too many sign-in attempts.',
    rateLimitedBody: 'Please try again in {duration}.',
    rateLimitedFallbackBody:
      'Please wait a moment before trying to sign in again.',
    unavailableTitle: 'Can’t reach the ClassroomCast server.',
    unavailableBody:
      'Check you’re connected to the classroom Wi-Fi and the local server is switched on, then try again.',
    studentNotePrefix: 'Students don’t sign in. They join as guests at',
    studentNoteSuffix: 'with the class code.',
    backToLanding: 'Back to local landing page',
  },
  portal: {
    signedInPrefix: 'Signed in as',
    title: 'Choose a portal',
    description:
      'You have more than one role. Each portal only shows what that role may do — being a system administrator doesn’t give you network authority, and the other way round.',
    authorityNote:
      'Network authority covers only the kits your infrastructure owner approved for you. You can switch portals from the sidebar.',
    checkingSession: 'Checking your sign-in…',
  },
  accessDenied: {
    eyebrow: 'Access denied',
    title: 'You don’t have permission to open this page',
    descriptionWithRoles:
      'This area is restricted to accounts with a different role. Go back to a portal your account can use, or sign in with another staff account.',
    descriptionNoRoles:
      'Your account doesn’t have an active staff role assigned yet. Ask your system administrator to assign your role.',
    goToMyPortal: 'Go to my workspace',
    choosePortal: 'Choose a portal',
    switchAccount: 'Sign in with another account',
  },
  portalPlaceholders: {
    teacher: {
      eyebrow: 'Teacher workspace',
      title: 'My classes',
      description:
        'Your teacher dashboard, class creation form, join codes, and waiting room will appear here next.',
      statusLink: 'Check local server status',
    },
    sys: {
      eyebrow: 'System administration · SYS',
      title: 'System dashboard',
      description:
        'Accounts, roles, application settings, restriction profiles, and the audit log. Network enforcement stays in the network portal.',
      statusLink: 'Check local server status',
    },
    net: {
      eyebrow: 'Network administration · NET',
      title: 'Network dashboard',
      description:
        'Readiness checks, applying and verifying restrictions, and recovery for your assigned classroom kits.',
      statusLink: 'Open diagnostics and server check',
    },
  },
  home: {
    eyebrow: 'Local setup · service diagnostics',
    title: 'Is everything here working?',
    subtitle:
      'Check that the local database, live state cache, and media server are responding on this machine.',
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
    capacityNoteTitle: 'Tested capacity',
    capacityNoteBody:
      'Running services is not the same as tested capacity. Target class size is planned for 50–150 students once load tests run.',
  },
  notFound: {
    eyebrow: 'Page not found',
    title: 'We couldn’t find that page',
    description: 'Check the address or go back to the home screen to continue.',
    returnHome: 'Go to home',
  },
} as const;
