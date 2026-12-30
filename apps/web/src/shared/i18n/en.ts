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
    screenShare: 'Screen share',
    participants: 'Participants',
    attendance: 'Attendance',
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
    staffSessions: 'Staff sessions',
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
    title: 'Join your class',
    subtitle: 'Enter the code your teacher shows on the board.',
    qrTipTitle: 'Using a QR code?',
    qrTipBody:
      'Point your phone camera at the QR code on the board to fill the code in automatically, or type the 6-character code below.',
    prefilledCodeHint: 'Filled in from your QR link. Enter your name to join.',
    codeLabel: 'Class code',
    codePlaceholder: 'K7Q-42M',
    codeHint: 'Letters and numbers, like K7Q-42M. Not case-sensitive.',
    codeFormatError: 'Class codes have 6 letters and numbers, like K7Q-42M.',
    codeNotFoundError:
      'Code not found. Check the code on the board and try again — 0 and O look alike.',
    codeExpiredTitle: 'This class code has expired.',
    codeExpiredBody:
      'Ask your teacher for the current code on the board and enter it below.',
    codeExpiredFieldError: 'Enter the current code from the board.',
    nameLabel: 'Your name',
    namePlaceholder: 'Enter your name',
    nameHint:
      'Use the name your teacher knows you by. Only your teacher sees it.',
    nameTooShortError: 'Enter your name — at least 2 letters.',
    nameTooLongError: 'Use a shorter name (200 characters or fewer).',
    studentRefLabel: 'Student number',
    studentRefOptionalTag: '(optional)',
    studentRefPlaceholder: 'WPA-008',
    studentRefHint:
      'Optional. Enter this if your teacher uses a class roster so attendance matches you automatically.',
    studentRefFormatError:
      'Enter a student number like WPA-008 (2–4 letters and 3 digits), or leave this blank.',
    submitButton: 'Join class',
    submittingButton: 'Checking the code…',
    footerNote:
      'Or scan the QR code on the board with your phone camera — the code fills itself in. No account needed.',
    fullTitle: 'Class is full.',
    fullBody:
      'Ask your teacher — they can add seats or let someone out, then try again.',
    rateLimitedTitle: 'Too many tries right now.',
    rateLimitedBody: 'Wait a moment, then check the code and try again.',
    unavailableTitle: 'Can’t reach the classroom server.',
    unavailableBody:
      'Check you’re connected to the classroom Wi-Fi (not mobile data), then try again.',
    staffLink: 'Staff sign in',
  },
  guestWaiting: {
    waitingTitle: 'Waiting for your teacher to let you in',
    waitingBody:
      'Keep this tab open. This page moves on by itself as soon as your teacher lets you in.',
    notStartedTitle: 'Your teacher hasn’t started the class yet',
    notStartedBody:
      'Your request is saved. This page updates by itself when your teacher starts the class and lets you in.',
    nameLabel: 'Your name',
    askedAtLabel: 'Asked at',
    checkNowButton: 'Check status',
    checkingButton: 'Checking…',
    useAnotherCodeButton: 'Use a different code',
    retryingNotice:
      'Checking connection to the classroom server. We’ll keep trying automatically.',
    admittedTitle: 'You’re in',
    admittedBody: 'Your teacher let you in.',
    admittedAutoBody: 'This class lets students straight in.',
    openLessonButton: 'Open the lesson',
    activatingButton: 'Opening class…',
    activationErrorTitle: 'Almost in — couldn’t open the class yet.',
    activationErrorBody:
      'Check you’re still on the classroom Wi-Fi, then try again.',
    noRequestTitle: 'We couldn’t find your join request',
    noRequestBody:
      'Enter the class code on the join page to ask your teacher to let you in.',
    goToJoinButton: 'Join a class',
    checkingStatus: 'Checking your class status…',
  },
  guestOutcomes: {
    privacyFooter:
      'Nothing from the lesson is saved on this device. ClassroomCast doesn’t keep your browsing history.',
    rejected: {
      chip: 'Rejected',
      title: 'Your teacher didn’t let you in',
      body: 'Your request wasn’t approved, so the class stays closed on this browser. Ask your teacher in person if you think that’s a mistake.',
      action: 'Back to join',
    },
    ended: {
      chip: 'Class ended',
      title: 'This class has ended',
      body: 'This class is no longer open and its join code no longer works. You can close this tab or join another class.',
      action: 'Join another class',
    },
    blocked: {
      chip: 'Blocked',
      title: 'This browser can’t join this class',
      body: 'Your teacher blocked this browser for this class. If you think it’s a mistake, talk to your teacher in person.',
      action: 'Back to home',
    },
    removed: {
      chip: 'Removed',
      title: 'You were removed from the class',
      body: 'Your teacher removed you from the class. You can ask to join again with the code — your teacher decides.',
      action: 'Ask to join again',
    },
    full: {
      chip: 'Class full',
      title: 'This class is full',
      body: 'Every seat is taken right now. Ask your teacher — they can add seats or make room, then try again.',
      action: 'Try again',
    },
  },
  guestClass: {
    heading: 'You’re in class',
    screen: 'Teacher’s shared screen',
    paused: 'Paused by your teacher',
    reconnecting: 'Connection lost — reconnecting…',
    failed: 'The lesson video can’t play. Retry video to reconnect.',
    unavailable:
      'Can’t connect to the lesson. Check your connection. We’ll retry automatically.',
    retry: 'Retry video',
    mute: 'Mute',
    unmute: 'Unmute',
    blocked: 'Sound was blocked. Choose Unmute to try again.',
    volume: 'Volume',
    full: 'Full screen',
    exit: 'Exit full screen',
    leaveTitle: 'Leave the class?',
    leaveHint: 'You can come back with the code while the class is open.',
    stay: 'Stay',
    leave: 'Leave',
    waitingForScreenTitle: 'Waiting for your teacher’s screen',
    waitingForScreenBody:
      'You are in the class. When your teacher shares their screen, it will appear right here.',
    leaveButton: 'Leave class',
    sessionNote: 'Connected as a guest on this classroom network.',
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
    logoutPendingTitle: 'Sign-out is not confirmed yet.',
    logoutPendingBody:
      'Protected pages are locked while ClassroomCast confirms your sign-out. Retry to finish.',
    logoutRetryButton: 'Retry sign-out',
    logoutRetryingButton: 'Confirming sign-out…',
    logoutUnconfirmed:
      'The server did not confirm sign-out. Your protected pages remain locked.',
    logoutUnavailable:
      'The local server could not be reached. Sign-out is still pending; reconnect and retry.',
    logoutStorageFailure:
      'This browser could not save the pending sign-out state. Enable local storage, then retry.',
    logoutSuccessTitle: 'You’re signed out.',
    logoutSuccessBody: 'The server confirmed that your session is inactive.',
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
    coordinationUnavailableBody:
      'This browser cannot safely renew your staff session across tabs. Update to a browser that supports Web Locks and local storage, then reload and sign in again.',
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
  sessionWarning: {
    title: 'Your sign-in is ending soon',
    remaining: 'This session ends in {duration}.',
    body: 'Sign in again to continue managing this classroom. Your current class will not be ended.',
    reauthenticate: 'Sign in again',
  },
  sessionManagement: {
    eyebrow: 'Account security',
    title: 'Staff sessions',
    description:
      'Review active and recent sign-ins for this account. Last activity is approximate and may be up to five minutes old.',
    current: 'This session',
    active: 'Active',
    expired: 'Expired',
    revoked: 'Revoked',
    created: 'Created',
    lastActivity: 'Last activity',
    noActivity: 'No activity recorded',
    expires: 'Absolute expiry',
    revoke: 'Revoke session',
    revokeTitle: 'Revoke this session?',
    revokeBody:
      'That sign-in will lose access immediately and cannot renew. This action does not affect the current session.',
    confirmRevoke: 'Revoke session',
    loading: 'Loading sessions…',
    loadFailure:
      'Sessions could not be loaded. Check the local server and try again.',
    revokeFailure:
      'The session could not be revoked. Refresh the list and try again.',
    empty: 'No current or recent sessions were found.',
    backToWorkspace: 'Back to workspace',
    devicePrivacy:
      'Device and browser details are not collected for this list.',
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
  classroom: {
    apiNotReadyTitle: 'Class management isn’t connected on this server yet',
    apiNotReadyBody:
      'Your local server is running, but the class list and creation services are still being built. You can test screen sharing preview or check local server health now.',
    apiErrorTitle: 'Couldn’t load your classes',
    apiErrorBody:
      'Check that the local ClassroomCast server is running, then try again.',
    actionNotAvailableNote:
      'This class action isn’t connected on the local server yet. Try again once the class service is available.',
    actionErrorNote:
      'Couldn’t reach the local server to finish that change. Check that the server is running and try again.',
    unauthorizedNote: 'Your sign-in ended. Sign in again to continue.',
    openScreenShareButton: 'Test screen sharing',
    backToMyClasses: 'Back to my classes',
    newClassButton: 'New class',
    noClassesTitle: 'No classes yet',
    noClassesBody: 'Create your first class to get a join code and QR code.',
    noRestrictionsOption: 'No restrictions',
    admissionManualLabel: 'Code + my approval',
    admissionManualHint:
      'Students enter the code, then wait until you let them in. Recommended.',
    admissionAutoLabel: 'Code only — automatic',
    admissionAutoHint:
      'A valid code lets students straight in, while the class is open and seats are free.',
    admissionRuleNote:
      'Both ways check the class is open, the seat limit and anyone you’ve blocked.',
    dashboard: {
      eyebrow: 'Teacher workspace',
      greetingPrefix: 'Welcome,',
      activeClassEyebrow: 'Active class',
      recentHeading: 'All classes',
      inClassLabel: 'In class (seats)',
      waitingLabel: 'Waiting for approval',
      joinCodeLabel: 'Join code',
      joinCodeHidden: 'Hidden',
      openLiveButton: 'Open live class',
      seeJoinInfoButton: 'Join info',
      seeSummaryButton: 'See closure summary',
      finishClosingButton: 'Finish closing class',
      finishClosingShortButton: 'Finish closing',
      startClassButton: 'Start class',
      readinessEyebrow: 'Local readiness',
      readinessTitle: 'Is everything here working?',
      checkAgainButton: 'Check again',
      checkingLabel: 'Checking…',
      capacityTitle: 'Class size',
      capacityChip: 'Not tested',
      capacityNote:
        'Target is 50–150 students. Running services is not the same as tested capacity.',
      tableHeaders: {
        title: 'Class',
        kit: 'Kit',
        seats: 'Seats',
        admission: 'Joining',
        status: 'Status',
        action: 'Action',
      },
    },
    form: {
      createTitle: 'New class',
      createSubtitle:
        'Creating a class doesn’t start it, share your screen or change the network.',
      aboutSection: 'About the class',
      titleLabel: 'Class title',
      titlePlaceholder: 'e.g. Web Programming — Group A',
      titleRequired: 'Give the class a title students will recognise.',
      descriptionLabel: 'Description',
      optionalTag: '(optional)',
      descriptionPlaceholder: 'Short note for yourself or students',
      whereSection: 'Where and how many',
      scopeLabel: 'Portable network',
      scopeHint:
        'Only kits you’re allowed to use are listed. One active class per kit.',
      scopesNotReadyTitle: 'Portable kits aren’t available from the server yet',
      scopesNotReadyBody:
        'Once the local server provides your assigned kits, they will appear here automatically. You can still test the class title and seat checks below.',
      allKitsBusyTitle: 'All your portable kits currently have an active class',
      allKitsBusyBody:
        'Only one active class per kit is allowed. Cancel or end your current class on My classes before creating another.',
      allKitsBusyOption: 'No free kits available right now',
      noKitsOption: 'No kits returned by server yet',
      scopeRequiredError:
        'A portable kit from the server is required before creating a class.',
      capacityLabel: 'Seats',
      capacityHint:
        'Planned for 50–150 per class. Enter any whole number from 1 to 150.',
      capacityError: 'Enter a whole number from 1 to 150.',
      capacityBelowAdmitted:
        'Seats cannot be fewer than the students already in class.',
      admissionSection: 'How students get in',
      restrictionsSection: 'Website restrictions',
      profileLabel: 'Restriction profile',
      profileHint:
        'Restrictions are applied and checked when you press Start class — not when you create the class.',
      summaryEyebrow: 'Summary',
      summaryNetwork: 'Network',
      summarySeats: 'Seats',
      summaryAdmission: 'Joining',
      summaryRestrictions: 'Restrictions',
      untitledPreview: 'Untitled class',
      whatNextTitle: 'What happens next',
      whatNextSteps: [
        'Create — you get a link, QR code and class code.',
        'Start class — restrictions are applied and verified before opening.',
        'Share screen — your browser asks what to share.',
        'End class — access closes and the kit’s network is restored.',
      ],
      submitCreate: 'Create class',
      submittingCreate: 'Creating…',
      fixErrorsPrefix: 'Fix',
      fixErrorsSuffix: 'thing(s) before continuing. Each one is marked below.',
      createdBadge: 'Class created — not started',
      createdNote:
        'Students can open the join page now, but nobody gets in until you press Start class.',
      seeJoinInfo: 'See joining information',
    },
    detail: {
      notFoundTitle: 'Class not found',
      notFoundBody:
        'This class may have been cancelled or removed. Go back to My classes.',
      editButton: 'Edit details',
      editDialogTitle: 'Edit class details',
      saveChanges: 'Save changes',
      savingChanges: 'Saving…',
      cancelClassButton: 'Cancel class…',
      cancelDialogTitle: 'Cancel this class?',
      cancelDialogBody:
        'The join code stops working immediately and this portable kit becomes free for another class. Nobody has been admitted yet.',
      keepClassButton: 'Keep class',
      confirmCancelButton: 'Cancel class',
      showProjectorButton: 'Show on projector',
      startClassButton: 'Start class',
      startingClassButton: 'Starting…',
      goToLiveButton: 'Go to live class',
      endClassButton: 'End class…',
      retryEndButton: 'Retry closing class',
      retryingEndButton: 'Retrying…',
      startConflicts: {
        restrictionsUnverified:
          'Website restrictions for this class haven’t been applied and verified on this kit yet. Have a network administrator apply and verify them, or edit the class to choose No restrictions, then press Start class.',
        existingRestrictionsUnrestored:
          'Previous network restrictions on this kit haven’t been restored yet. Wait for restoration to finish or contact IT before starting a class without restrictions.',
        scopeOrCode:
          'Can’t start this class right now. Replace the join code if it expired, or check with IT that you still have access to this portable kit.',
        invalidState:
          'This class can’t be started because it has already started or ended. Refresh to see its latest status.',
      },
      endConflicts: {
        invalidState:
          'Only an open class can be ended. Refresh to see its latest status.',
      },
      endDialogTitle: 'End this class?',
      endDialogConsequences: [
        'Screen sharing stops and every student loses access.',
        'The join code stops working.',
        'Network rules on this kit are restored and verified.',
      ],
      endDialogNoReopen:
        'You can’t reopen an ended class. Start a new one instead.',
      keepTeachingButton: 'Keep teaching',
      confirmEndButton: 'End class',
      howStudentsJoin: 'How students join',
      stepWifi: '1 · Connect to Wi-Fi',
      stepOpen: '2 · Open',
      stepCode: '3 · Enter the class code',
      copyCodeButton: 'Copy code',
      copiedCodeButton: 'Copied',
      replaceCodeButton: 'Replace code',
      codeUnavailable: 'Replace the code to show it again.',
      notFoundActionError:
        'This class could not be found or is no longer available.',
      qrCaptionPrefix: 'The QR code opens',
      qrCaptionSuffix: '— the same page and code shown here.',
      qrNoCodeCaptionSuffix:
        '— click Replace code to include a fresh class code in the QR.',
      joiningAsideEyebrow: 'Joining',
      waitingRowLabel: 'Waiting to be let in',
      inClassRowLabel: 'In class',
      screenRowLabel: 'Your screen',
      startExplainNote:
        'Start class lets students join and applies restrictions if chosen. It does not share your screen — you choose what to share next.',
      closureTitle: 'Class ended',
      closureSubtitle:
        'Two separate results: your class can be closed even while network rules are still being restored.',
      closureTrackClass: '1 · Class closure',
      closureTrackNetwork: '2 · Network restore',
      closureAccessStopped: 'Screen sharing stopped and join code closed.',
      closureAccessNote: 'Students can no longer join or view this class.',
      closurePendingTitle: 'Stopping screen sharing and closing the join code…',
      closurePendingNote:
        'New students are blocked from joining. Press Retry closing class if this does not complete.',
      closureUnresolvedTitle:
        'Screen sharing closure hasn’t been confirmed yet.',
      closureUnresolvedNote:
        'New students are blocked from joining, but stopping the live screen room could not be confirmed. Press Retry closing class once the media server is running — this portable kit stays reserved until closure is confirmed.',
      closureNetworkRestored: 'Prior network rules restored and verified.',
      closureNetworkNone:
        'No temporary website restrictions were applied for this class.',
      closureNetworkFailed:
        'Network restore has not been confirmed yet. ClassroomCast keeps retrying and IT has been notified.',
    },
    projector: {
      eyebrow: 'Join the class',
      exitButton: 'Exit projector view',
      closedBanner: 'This class has ended. The join code no longer works.',
      closingBanner: 'This class is closing. The join code no longer works.',
      stepWifi: '1 · Connect to Wi-Fi',
      stepScan: '2 · Scan the QR code, or open',
      stepCode: '3 · Enter the class code',
      guestHint:
        'No account needed. Type your name the way your teacher knows it.',
      statInClass: 'In class',
      statWaiting: 'Waiting for the teacher',
      statSeatsLeft: 'Seats left',
      offlineFooterPrefix: 'Only works on the',
      offlineFooterSuffix:
        'network — there’s no internet connection here, and that’s expected.',
    },
    live: {
      backToDetails: 'Join info & details',
      eyebrowFallback: 'Live class',
      closingAlertTitle: 'This class is closing.',
      closingAlertBody:
        'New students are blocked from joining, but stopping the live screen room hasn’t been confirmed yet. Open closure status to retry.',
      seeClosureStatusButton: 'See closure status',
      waitingHeading: 'Waiting to be let in',
      waitingCountSuffix: 'waiting',
      waitingEmpty: 'Nobody is waiting.',
      waitingAskedPrefix: 'Asked to join',
      refreshWaitingButton: 'Refresh list',
      refreshingWaitingButton: 'Refreshing…',
      admitButton: 'Admit',
      rejectButton: 'Reject',
      admittedHeading: 'In class',
      admittedEmpty: 'No students have joined yet.',
      tableStudent: 'Student',
      tableAsked: 'Asked',
      tableStatus: 'Status',
      restrictionsHeading: 'Website restrictions',
      restrictionsNoneNote:
        'No website restrictions are active for this class.',
      restrictionsActiveNote:
        'Website rules block sites by name — not complete traffic control.',
      joiningCardHeading: 'Joining',
      openProjectorButton: 'Projector view',
      admittedToastSuffix: 'admitted to the class.',
      rejectedToastSuffix: 'declined.',
      conflictMessages: {
        CLASS_FULL:
          'Class is full. Increase seats or remove someone before admitting another student.',
        CODE_EXPIRED:
          'The join code expired. Replace the code on Join info before admitting waiting students.',
        BLOCKED: 'This device is blocked in this class and cannot be admitted.',
        NOT_PENDING: 'This request was already handled.',
        CLASS_NOT_OPEN: 'Start the class before admitting students.',
        ACCESS_DENIED:
          'You don’t have permission to manage participants in this class.',
        NOT_FOUND: 'Could not find that student request.',
        INVALID_REQUEST: 'Could not process that request. Try refreshing.',
        NOT_ALLOWED:
          'That action isn’t available for this student’s current status. Refresh to see the latest state.',
        OPERATION_ID_REUSED:
          'That action request was already used for another student. Try again.',
        GENERIC: 'Could not update that student right now. Try again.',
      },
    },
    participants: {
      title: 'Participants',
      backToLive: 'Back to live class',
      backToDetails: 'Back to class details',
      manageButton: 'Manage participants',
      openFromCardButton: 'Participants',
      refreshButton: 'Refresh list',
      refreshingButton: 'Refreshing…',
      chooseClassEyebrow: 'Participants',
      chooseClassTitle: 'Choose a class',
      chooseClassBody:
        'Select a class below to view who has joined and manage participant access.',
      openParticipantsButton: 'Open participants',
      noClassesTitle: 'No classes yet',
      noClassesBody:
        'Create a class first. Participants will appear here once students ask to join.',
      loading: 'Loading participants…',
      loadError:
        'Couldn’t load the participant list right now. Check that the local server is running and try again.',
      forbiddenError:
        'You don’t have permission to view participants for this class.',
      classClosedNote:
        'This class is no longer open. Participant controls are read-only.',
      statInClass: 'In class',
      statWaiting: 'Waiting',
      statRejected: 'Rejected',
      statRemoved: 'Removed',
      statBlocked: 'Blocked',
      filtersAriaLabel: 'Filters',
      searchLabel: 'Search by name',
      searchPlaceholder: 'e.g. Sok',
      admissionFilterLabel: 'Admission',
      connectionFilterLabel: 'Connection',
      filterAll: 'All',
      filterAny: 'Any',
      shownSuffix: 'shown',
      emptyAll: 'No students have asked to join this class yet.',
      emptyFiltered: 'No one matches these filters.',
      clearFiltersButton: 'Clear filters',
      listAriaLabel: 'Participant list',
      colName: 'Name',
      colAdmission: 'Admission',
      colConnection: 'Connection',
      colRequested: 'First valid request',
      colAdmitted: 'Let in at',
      colVideoAccess: 'Video access',
      colActions: 'Actions',
      unnamedStudent: 'Unnamed guest',
      connectionConnected: 'Connected',
      connectionReconnecting: 'Reconnecting…',
      connectionDisconnected: 'Disconnected',
      connectionNone: '—',
      videoReceiving: 'Receiving',
      videoPaused: 'Paused',
      videoRemovalRequested: 'Removal requested…',
      videoEndedConfirmed: 'Ended — confirmed',
      videoUnresolved: 'Cleanup unresolved',
      videoNone: '—',
      admitButton: 'Admit',
      rejectButton: 'Reject',
      removeButton: 'Remove',
      blockButton: 'Block',
      retryCleanupButton: 'Retry cleanup',
      retryingCleanupButton: 'Retrying…',
      removeDialogTitlePrefix: 'Remove ',
      removeDialogTitleSuffix: '?',
      removeDialogBodyManual:
        'They leave the class now and lose access to your shared screen. They can still ask to join again with the class code.',
      removeDialogBodyAuto:
        'They leave the class now and lose access to your shared screen. Because this class lets students straight in with the code, they can rejoin right away — use Block if you want to keep this browser out.',
      removeDialogCancel: 'Keep in class',
      removeDialogConfirm: 'Remove',
      removeDialogSubmitting: 'Removing…',
      blockDialogTitlePrefix: 'Block ',
      blockDialogTitleSuffix: '?',
      blockDialogBody:
        'They’re removed now if still in class, and this browser can’t ask to join this class again. On another device they could — you’d see a new request.',
      blockDialogCancel: 'Cancel',
      blockDialogConfirm: 'Block',
      blockDialogSubmitting: 'Blocking…',
      removedEndedSuffix: 'removed. Video access ended — confirmed.',
      removedNoneSuffix: 'removed from the class.',
      removedUnresolvedSuffix:
        'removed, but ending their video access hasn’t been confirmed yet. Use Retry cleanup — retrying is safe and never applies twice.',
      blockedEndedSuffix:
        'blocked from this class. Video access ended — confirmed.',
      blockedNoneSuffix: 'blocked from this class.',
      blockedUnresolvedSuffix:
        'blocked, but ending their video access hasn’t been confirmed yet. Use Retry cleanup — retrying is safe and never applies twice.',
      retrySafeHint:
        'Retrying cleanup is safe and never removes or blocks someone twice.',
      aboutBlockingTitle: 'About blocking',
      aboutBlockingBody:
        'Students join as guests without accounts, so a block applies to one browser on one device for this class. The same student on another device can ask to join again — you’ll see the request and can reject it.',
      detailDialogEyebrow: 'Participant details',
      detailLoading: 'Checking latest participant status…',
      detailLoadError:
        'Couldn’t refresh this participant’s details from the local server. Showing the latest list information.',
      detailRefreshButton: 'Refresh status',
      detailRefreshingButton: 'Refreshing…',
      detailCloseButton: 'Close details',
      detailFieldAdmission: 'Admission',
      detailFieldConnection: 'Connection',
      detailFieldVideoAccess: 'Video access',
      detailFieldRequestedAt: 'First valid request',
      detailFieldAdmittedAt: 'Let in at',
      detailFieldLastSeenAt: 'Last seen',
      detailFieldRejectedAt: 'Rejected at',
      detailFieldRemovedAt: 'Removed at',
      detailFieldBlockedAt: 'Blocked at',
      detailOpenAriaPrefix: 'View details for ',
    },
    screenCapture: {
      heading: 'Your screen',
      sourceHeading: 'What will students see?',
      sources: {
        screen: {
          title: 'Entire screen',
          hint: 'Everything on one display. Turn off personal notifications first.',
        },
        window: {
          title: 'One window',
          hint: 'Only one app (such as VS Code or slides). Other windows stay private.',
        },
        tab: {
          title: 'One browser tab',
          hint: 'Only one browser tab. Reliable way to share tab sound.',
        },
      },
      shareAudioLabel: 'Share computer or tab sound',
      shareAudioHint:
        'Tick “Share audio” in your browser’s picker window too if you want sound.',
      micOptionLabel: 'My microphone',
      micOptionHint:
        'Your voice. Your browser asks for microphone permission once.',
      shareButton: 'Share screen',
      startingButton: 'Opening picker…',
      changeSourceButton: 'Change what you share',
      pauseButton: 'Pause',
      pausingButton: 'Pausing…',
      resumeButton: 'Resume',
      resumingButton: 'Resuming…',
      stopButton: 'Stop sharing',
      stopDialogTitle: 'Stop sharing your screen?',
      stopDialogBodyLive:
        'Students will stop seeing your screen and will see the waiting screen instead. Your class stays open and no one is removed.',
      stopDialogBodyPreview:
        'Your local preview will close. You can start a new preview anytime.',
      stopDialogCancel: 'Keep sharing',
      stopDialogConfirm: 'Stop sharing',
      stopDialogSubmitting: 'Stopping…',
      micMuteButton: 'Mute mic',
      micUnmuteButton: 'Unmute mic',
      micEnableButton: 'Turn on mic',
      micEnablingButton: 'Starting mic…',
      micOnChip: 'Mic on',
      micMutedChip: 'Mic muted',
      captureFailed:
        'Your screen couldn’t be captured. Choose another window or tab and try again.',
      sharingFailed:
        'Screen sharing failed. Check your connection, then choose Share screen again.',
      sharingDenied:
        'You don’t have access to share here. Sign in as the teacher who opened this class.',
      alreadySharing:
        'This class already has a screen share. Stop it on the original device before trying again.',
      unconfirmed:
        'Local capture stopped. We couldn’t confirm that sharing stopped for the class. Check your connection and retry stopping.',
      retryStop: 'Retry stop',
      shared:
        'Your screen is shared with the class. Stop sharing before choosing another screen.',
      stagePaused:
        'Sharing is paused. Students see a paused notice and stay in class. Choose Resume when you’re ready.',
      pausedNote:
        'Sharing is paused. Your screen and sound are hidden from students while the class stays open.',
      pauseFailed:
        'Couldn’t pause sharing right now. Your screen is still live — check your connection and try again.',
      resumeFailed:
        'Couldn’t resume sharing right now. Check your connection and try again, or stop and share again.',
      resumeCaptureEnded:
        'Your shared screen or window closed while paused. Choose Share screen to pick it again.',
      micDenied:
        'Microphone permission was denied. Allow microphone access in browser settings — your screen is still shared without voice.',
      micNotFound:
        'No microphone was found on this device. Connect a microphone to share your voice — your screen is still shared.',
      micUnavailable:
        'Your microphone couldn’t be started right now. Check that another app isn’t using it — your screen is still shared.',
      micUnsupported:
        'This browser cannot access your microphone here. Open ClassroomCast on localhost or HTTPS to share voice.',
      systemAudioTabOnlyWarning:
        'On Mac, Chrome and Edge only share sound from a single browser tab — pick “One browser tab” above for computer sound.',
      systemAudioUnsupportedWarning:
        'This browser does not support sharing computer or tab sound. Your screen will share without computer sound.',
      systemAudioFallbackNotice:
        'Your browser couldn’t include computer sound, so your screen is shared without it.',
      systemAudioMissingNotice:
        'No computer sound was included. Tick “Share audio” in your browser’s picker next time if you need sound.',
      stageRestart:
        'To share again, click Share screen and choose a screen, window or tab.',
      stageIdle:
        'Not sharing yet. Click Share screen and choose a display, window or tab in your browser.',
      stageCancelled:
        'You cancelled screen selection or sharing was blocked. Allow screen sharing in your browser permissions, then choose Share screen to try again.',
      stagePermissionDenied:
        'Your browser blocked screen capture. Allow screen sharing in browser permissions, then try again.',
      stageUnsupported:
        'This browser cannot share a screen here. Open ClassroomCast on localhost or HTTPS in a desktop browser.',
      stageStopped:
        'Screen sharing stopped. Your class is still open and students remain in class.',
      preview: 'Local preview',
      stageActiveNote:
        'Local preview active. Stopping sharing never ends the class or removes students.',
      audioOnChip: 'Audio included',
      audioOffChip: 'Video only',
      previewLabel: 'Live preview of the screen you are sharing',
      pageEyebrow: 'Screen sharing setup',
      pageTitle: 'Share your screen',
      pageSubtitle:
        'Test your browser’s screen capture picker and local preview. Nothing is shared until you choose a display, window or tab in your browser.',
      compatHeading: 'What works where',
      compatColumns: {
        browser: 'Teacher browser',
        screen: 'Screen / window',
        systemSound: 'Whole-computer sound',
        tabSound: 'Tab sound',
      },
      compatRows: [
        {
          browser: 'Chrome / Edge on Windows',
          screen: 'Yes',
          systemSound: 'Yes',
          tabSound: 'Yes',
        },
        {
          browser: 'Chrome / Edge on Mac',
          screen: 'Yes',
          systemSound: 'No',
          tabSound: 'Tab only',
        },
        {
          browser: 'Firefox',
          screen: 'Yes',
          systemSound: 'No',
          tabSound: 'No',
        },
        {
          browser: 'Safari on Mac',
          screen: 'Yes',
          systemSound: 'No',
          tabSound: 'No',
        },
      ],
      compatNote:
        'Based on current browser behaviour; not yet tested on a classroom kit. Use Chrome or Edge on Windows for the most reliable sound.',
      detectedBrowserPrefix: 'Detected:',
    },
  },
  attendance: {
    status: {
      present: 'Present',
      late: 'Late',
      pending: 'Pending',
      absent: 'Absent',
    },
    summary: {
      ariaLabel: 'Attendance summary',
      expected: 'Expected',
      present: 'Present',
      late: 'Late',
      pending: 'Pending',
      absent: 'Absent',
      attendedRate: 'Attended (present + late)',
    },
    dashboard: {
      eyebrow: 'Attendance',
      title: 'Attendance',
      backToClass: 'Back to class',
      startedPrefix: 'Started',
      liveChip: 'Live — updates as students join',
      finalisedChipPrefix: 'Finalised ·',
      refreshButton: 'Refresh',
      expectedStudentsButton: 'Expected students',
      finaliseButton: 'Finalise attendance…',
      switchClassLabel: 'Class:',
      noClassesBody:
        'Create a class first to manage its expected student list and track attendance.',
      createClassButton: 'Create a class',
      loading: 'Loading attendance…',
      finalisedHint:
        'Attendance is final. Matches and corrections stay possible.',
      notStartedFinaliseHint:
        'Start and end the class before finalising attendance.',
      openClassFinaliseHint:
        'You can finalise attendance once the class has ended.',
      finalisedNotice:
        'Attendance finalised. Pending students are now marked Absent and the expected list is locked.',
      matchedNoticeSuffix: 'matched to the guest.',
      ruleHeading: 'The rule.',
      ruleWithTimePrefix:
        'Time is a student’s first valid join request, not when you let them in. Up to and including',
      ruleWithTimeSuffix:
        '(15 minutes after start) is Present; after that is Late. Expected students who haven’t joined stay Pending until you finalise.',
      ruleBeforeStart:
        'The 15-minute on-time window starts when you open the class. Students who ask before start count as Present once admitted.',
      waitingBannerHeadingSuffix: 'still waiting to be let in.',
      waitingBannerBody:
        'They count once you let them in — using the time they first asked.',
      reviewRequestsButton: 'Review requests',
      unmatchedTitle: 'Joined, but not on your list',
      unmatchedSubtitle:
        'Guests type their own name, so it may not match. Match them to an expected student, or leave them out of attendance.',
      unnamedGuest: 'Unnamed guest',
      askedAtPrefix: 'asked at',
      matchToLabel: 'Match to',
      chooseStudentOption: 'Choose a student…',
      matchButton: 'Match',
      matchingButton: 'Matching…',
      emptyRosterTitle: 'No expected students yet',
      emptyRosterBody:
        'Add students manually or import a CSV file so ClassroomCast can track who is Present, Late, or Pending for this class.',
      addStudentsButton: 'Add expected students',
      importCsvButton: 'Import a CSV file',
      searchLabel: 'Search',
      searchPlaceholder: 'Name or student reference',
      filterAriaLabel: 'Filter students by attendance status',
      tabs: {
        all: 'All',
        present: 'Present',
        late: 'Late',
        pending: 'Pending',
        absent: 'Absent',
        corrected: 'Corrected',
      },
      columns: {
        student: 'Student',
        reference: 'Reference',
        firstRequest: 'First valid request',
        status: 'Status',
        note: 'Note',
        action: 'Action',
      },
      correctedFromPrefix: 'Corrected from',
      waitingNote: 'Waiting to be let in',
      joinedAsPrefix: 'Joined as',
      correctButton: 'Correct',
      noMatches: 'No students match your filter.',
      errors: {
        forbidden: 'You don’t have access to view attendance for this class.',
        notFound: 'This class was not found.',
        loadFailed:
          'Couldn’t load attendance right now. Check the local server and try again.',
        alreadyMatched:
          'That student or guest already has a match. Refresh the page to see the latest list.',
        notAdmitted: 'Only guests who have been let in can be matched.',
        classNotEnded: 'End the class first before finalising attendance.',
        classCancelled: 'A cancelled class cannot have attendance finalised.',
        genericAction:
          'That change couldn’t be saved right now. Refresh and try again.',
      },
    },
    finaliseDialog: {
      title: 'Finalise attendance?',
      bodyPendingSuffix: 'Pending student(s) become Absent.',
      bodyRest:
        'Present and Late stay as they are, and the expected student list locks. You can still match guests or correct any student afterwards with a reason.',
      cancelButton: 'Not yet',
      confirmButton: 'Finalise attendance',
      submittingButton: 'Finalising…',
    },
    correction: {
      title: 'Correct attendance',
      recordedAutomatically: 'Recorded automatically',
      firstRequestLabel: 'First valid request',
      hasNotJoined: 'Hasn’t joined',
      onTimeLimitLabel: 'On-time limit',
      fifteenMinAfter: '15 min after',
      correctedToLabel: 'Current correction',
      newStatusLabel: 'New status',
      newStatusHint:
        'Only Present, Late, and Absent. Pending clears when the student joins or when you finalise.',
      reasonLabel: 'Reason',
      reasonPlaceholder:
        'e.g. Was in the room on time, but classroom Wi-Fi did not connect until later',
      reasonHint:
        'At least 10 characters. Recorded with your name and time; students don’t see it.',
      statusRequiredError: 'Choose a new status.',
      statusUnchangedError: 'That is already this student’s status.',
      reasonMinError: 'Write a reason of at least 10 characters.',
      reasonMaxError: 'Keep the reason under 500 characters.',
      saveButton: 'Save correction',
      savingButton: 'Saving…',
      undoButton: 'Go back to automatic status',
      savedNoticeMiddle: 'is now marked',
      undoneNoticeMiddle: 'is back to automatic status:',
      saveErrorFallback: 'Couldn’t save that correction right now. Try again.',
    },
    roster: {
      backToAttendance: 'Back to attendance',
      title: 'Expected students',
      studentsCountSuffix: 'students',
      importCsvButton: 'Import a CSV file',
      matchingInfoHeading: 'How joiners are matched.',
      matchingInfoBody:
        'If a student gives a student reference, ClassroomCast matches on that first, otherwise on exact name. Everyone else waits for you to match on the Attendance page. This list gives no access to the class.',
      finalisedLockedNote:
        'Attendance is finalised, so the expected student list is locked. Matches and attendance corrections are still available on the Attendance page.',
      addSectionTitle: 'Add a student',
      fullNameLabel: 'Full name',
      fullNamePlaceholder: 'e.g. Bopha Heng',
      referenceLabel: 'Student reference',
      optionalTag: '(optional)',
      referencePlaceholder: 'WPA-051',
      addButton: 'Add student',
      addingButton: 'Adding…',
      searchLabel: 'Search',
      searchPlaceholder: 'Name or student reference',
      columns: {
        name: 'Name',
        reference: 'Student reference',
        today: 'Today',
        actions: 'Actions',
      },
      editButton: 'Edit',
      removeButton: 'Remove',
      saveButton: 'Save',
      savingButton: 'Saving…',
      loading: 'Loading expected students…',
      emptyList:
        'No expected students yet. Add one above or import a CSV file.',
      noSearchMatches: 'No students match your search.',
      addedNoticeSuffix: 'added. They’re Pending until they join.',
      savedNotice: 'Student details saved.',
      removedNoticeSuffix: 'removed from the expected list.',
      errors: {
        nameRequired: 'Enter the student’s full name.',
        nameTooLong: 'Name must be 200 characters or fewer.',
        invalidReference:
          'Use 2–4 letters, a dash, and 3 digits (for example, WPA-051).',
        duplicateReference:
          'Another student on this list already has that reference.',
        nameNeedsReference:
          'That name is already on the list. Add a student reference to tell them apart.',
        attendanceFinalised:
          'Attendance is already finalised, so the expected list cannot be changed.',
        loadFailed:
          'Couldn’t load the expected student list right now. Try again.',
        saveFailed: 'Couldn’t save that student right now. Try again.',
        removeFailed: 'Couldn’t remove that student right now. Try again.',
      },
      removeDialog: {
        titlePrefix: 'Remove ',
        titleSuffix: '?',
        bodyPending:
          'They haven’t joined yet, so taking them off the expected list changes nothing else.',
        bodyActivePrefix: 'They are currently marked',
        bodyActiveSuffix:
          'for this class. Removing them takes them out of the attendance list while keeping the saved record and their join request.',
        keepButton: 'Keep',
        confirmButton: 'Remove',
        removingButton: 'Removing…',
      },
    },
    import: {
      backToRoster: 'Back to expected students',
      title: 'Import expected students',
      onListNowSuffix: 'on the list now',
      subtitleFallback: 'Import a CSV list of expected students.',
      stepsAriaLabel: 'Import steps',
      step1: '1 · Choose file',
      step2: '2 · Check rows',
      step3: '3 · Done',
      step1Heading: '1 · Choose a CSV file',
      step1BodyPrefix: 'One student per row. Columns:',
      step1BodyMiddle: '(required) and',
      step1BodySuffix:
        '(optional, such as WPA-051). A header row is fine. Nothing is saved until you review the check results and click Import.',
      fileLabel: 'CSV file',
      checkingFile: 'Checking CSV rows…',
      sampleHint: 'Want to try how row checks work?',
      useSampleButton: 'Use sample CSV (sample-roster.csv)',
      step2HeadingPrefix: '2 · Check the rows ·',
      chooseAnotherButton: 'Choose another file',
      chipNewSuffix: 'new',
      chipSameSuffix: 'already on the list',
      chipInvalidSuffix: 'can’t be imported',
      columns: {
        row: 'Row',
        name: 'Name',
        reference: 'Student reference',
        result: 'Result',
      },
      rowNew: 'New',
      rowAlreadyListed: 'Already on the list',
      emptyCell: '(empty)',
      rowErrors: {
        nameRequired: 'No name',
        invalidName: 'Name too long or invalid',
        invalidReference: 'Reference format (use ABC-123)',
        repeatedInFile: 'Repeated in this file',
      },
      modeLegend: 'What should happen?',
      modeAddLabel: 'Add the new students to the current list',
      modeAddStaySuffix: 'stay',
      modeReplaceLabel: 'Replace the whole list with this file',
      replaceWarningPrefix:
        'student(s) not in the file will be taken off the list',
      replaceWarningBody:
        'along with their attendance entries for this class. Students who already joined keep their join requests.',
      importAddPrefix: 'Import',
      importAddSuffix: 'new student(s)',
      importReplacePrefix: 'Replace the list',
      importingButton: 'Importing…',
      doneTitle: 'Imported',
      doneReplacedPrefix: 'List replaced:',
      doneRemovedWord: 'removed',
      doneAddedWord: 'added',
      doneSkippedSuffix:
        'row(s) skipped. New students stay Pending until they join.',
      seeListButton: 'See the list',
      goToAttendanceButton: 'Go to attendance',
      errors: {
        notCsvSuffix:
          'isn’t a CSV file. Save it as CSV (Comma delimited) and try again.',
        tooLarge: 'That file is too large for a class list (over 200 KB).',
        invalidCsv:
          'That file couldn’t be read as a UTF-8 CSV or has no student rows.',
        noValidRows:
          'No valid rows were found in this file, so the list was not replaced.',
        previewFailed: 'Couldn’t check that CSV file right now. Try again.',
        importFailed: 'Couldn’t import that CSV file right now. Try again.',
      },
    },
  },
  admin: {
    eyebrow: 'System administration · SYS',
    common: {
      refreshButton: 'Refresh',
      refreshingButton: 'Refreshing…',
      loadErrorTitle: 'Couldn’t load administration data',
      loadErrorBody:
        'Check that the local ClassroomCast server is running and that your account still has the SYS role, then try again.',
      forbiddenTitle: 'System administrator access required',
      forbiddenBody:
        'This account doesn’t have permission for system administration. Sign in with a SYS account to continue.',
      sessionExpiredBody: 'Your sign-in ended. Sign in again to continue.',
      statusActive: 'Active',
      statusDisabled: 'Disabled',
      roleSummaryPrefix: 'Roles',
      noRolesAssigned: 'No roles assigned',
      noEmailRecorded: 'No email recorded',
      noUsernameRecorded: 'No username recorded',
    },
    dashboard: {
      title: 'System dashboard',
      subtitle:
        'Manage staff accounts, roles, classroom defaults and the audit log. Network enforcement stays in the Network administrator portal.',
      addStaffButton: 'Add staff account',
      statActiveStaff: 'Active staff',
      statTeachers: 'Teachers (TCH)',
      statSysAdmins: 'System admins (SYS)',
      statNetAdmins: 'Network admins (NET)',
      statDisabled: 'Disabled accounts',
      quickActionsTitle: 'System administration areas',
      quickActionsSubtitle:
        'Each area stays separate from classroom network enforcement.',
      openStaffLink: 'Manage staff accounts',
      openSettingsLink: 'Edit application settings',
      openAuditLink: 'Open full audit log',
      openStatusLink: 'Open service diagnostics',
      defaultsSummaryTitle: 'Current defaults for new classes',
      defaultsSeatsLabel: 'Default seats',
      defaultsSeatsSuffix: 'seats',
      defaultsAdmissionLabel: 'Default joining mode',
      defaultsStudentRefLabel: 'Student reference on join',
      defaultsStudentRefOn: 'Asked on join form',
      defaultsStudentRefOff: 'Not asked',
      defaultsUpdatedPrefix: 'Last updated',
      defaultsNeverUpdated: 'Using initial server defaults.',
      recentChangesTitle: 'Recent changes',
      recentChangesSubtitle: 'Latest recorded actions from the audit log.',
      recentChangesEmpty: 'No audit entries have been recorded yet.',
      servicesTitle: 'Application services',
      servicesSubtitle: 'Read-only status from the local server health check.',
      serviceApiLabel: 'Application server',
      serviceDatabaseLabel: 'Database',
      serviceRedisLabel: 'Live state cache',
      serviceLivekitLabel: 'Media server',
      boundaryNoteTitle: 'Separation of duties',
      boundaryNoteBody:
        'System administrators manage accounts, application defaults and audit records. Applying, verifying or restoring classroom network rules requires the NET role and approved kit scopes.',
    },
    users: {
      title: 'Staff accounts',
      subtitle:
        'Create accounts, update names and emails, manage TCH and NET roles, or disable accounts that should no longer sign in.',
      addStaffButton: 'Add staff account',
      searchLabel: 'Search staff',
      searchPlaceholder: 'Search by name, username or email',
      filterAll: 'All',
      filterTch: 'TCH',
      filterSys: 'SYS',
      filterNet: 'NET',
      filterDisabled: 'Disabled',
      shownSuffix: 'shown',
      colStaff: 'Staff member',
      colRoles: 'Roles',
      colStatus: 'Status',
      colActions: 'Action',
      editButton: 'Edit',
      youBadge: 'You',
      emptyAll: 'No staff accounts were returned by the server.',
      emptyFiltered: 'No staff accounts match that search or filter.',
      clearFiltersButton: 'Clear filters',
      roleLegendTitle: 'Staff roles on this server',
      roleLegendNote:
        'TCH and NET roles can be changed from Edit. The SYS role is read-only here until role-management governance is finalised.',
    },
    createStaff: {
      backToUsers: 'Back to staff accounts',
      title: 'Add staff account',
      subtitle:
        'Create a local staff account and set its initial password and roles. Share the username and password with the staff member in person.',
      identitySection: 'Account details',
      fullNameLabel: 'Full name',
      fullNamePlaceholder: 'e.g. Sokha Chan',
      fullNameHint: 'Shown on classes, attendance records and the audit log.',
      fullNameRequired: 'Enter the staff member’s full name.',
      fullNameTooLong: 'Use a shorter full name (200 characters or fewer).',
      usernameLabel: 'Username',
      usernamePlaceholder: 'e.g. sokha.chan',
      usernameHint: 'Used to sign in on this local server. Must be unique.',
      usernameRequired: 'Enter a username for signing in.',
      usernameTooLong: 'Use a shorter username (254 characters or fewer).',
      emailLabel: 'Email',
      optionalTag: '(optional)',
      emailPlaceholder: 'e.g. sokha@school.local',
      emailHint:
        'Optional. ClassroomCast runs offline and does not send emails.',
      emailInvalid: 'Enter a valid email address or leave this field blank.',
      passwordLabel: 'Initial password',
      passwordHint:
        '12 to 128 characters. Share it with the staff member directly — ClassroomCast cannot email passwords.',
      passwordRequired: 'Enter an initial password of at least 12 characters.',
      passwordLengthError:
        'Password must be between 12 and 128 characters long.',
      rolesSection: 'Initial roles',
      rolesHint:
        'Choose at least one role. You can update TCH and NET roles later.',
      rolesRequired: 'Select at least one role (TCH or NET).',
      netScopeWarning:
        'Assigning NET lets this account open the Network portal, but it still cannot apply or restore rules on a kit until network scope grants are assigned separately.',
      sysRoleNotice:
        'System administrator (SYS) accounts cannot be granted from this form. SYS access is provisioned separately.',
      submitButton: 'Create account',
      submittingButton: 'Creating account…',
      duplicateIdentityError:
        'That username or email is already in use. Choose a different username or email and try again.',
      invalidRequestError:
        'Check the account details, password length (12–128 characters) and selected roles, then try again.',
      roleUnavailableError:
        'One of the selected roles is not available on this server. Refresh and try again.',
      genericError:
        'Couldn’t create this staff account right now. Check the local server and try again.',
      successTitle: 'Staff account created',
      successBodyPrefix: 'Account ready for',
      successBodySuffix:
        'Share their username and initial password with them directly so they can sign in.',
      addAnotherButton: 'Add another account',
      viewAllStaffButton: 'Back to staff accounts',
      editCreatedButton: 'Edit this account',
    },
    editStaff: {
      backToUsers: 'Back to staff accounts',
      title: 'Edit staff account',
      subtitle:
        'Update account details, manage TCH and NET roles, or disable access.',
      switcherLabel: 'Switch staff account',
      notFoundTitle: 'Staff account not found',
      notFoundBody:
        'This account could not be found in the staff directory. Go back to Staff accounts to choose another.',
      detailsSectionTitle: 'Account details',
      detailsSectionSubtitle:
        'Full name and optional email can be changed here. Usernames stay fixed so audit history remains clear.',
      usernameReadonlyLabel: 'Username',
      fullNameLabel: 'Full name',
      emailLabel: 'Email',
      emailHint: 'Leave blank to remove the saved email address.',
      saveDetailsButton: 'Save details',
      savingDetailsButton: 'Saving…',
      detailsSavedNotice: 'Account details saved.',
      detailsUnchangedNote: 'No changes to save yet.',
      rolesSectionTitle: 'Assigned roles',
      rolesSectionSubtitle:
        'Choose which TCH and NET portals this account can use. Changes take effect immediately.',
      sysRoleLockedLabel: 'System administrator (SYS)',
      sysRoleLockedActiveNote:
        'This account holds SYS. SYS cannot be removed from this page.',
      sysRoleLockedInactiveNote:
        'SYS cannot be assigned from this page — it is provisioned separately.',
      netScopeNote:
        'Network administrator (NET) accounts only control kits where they hold an approved network scope grant.',
      saveRolesButton: 'Save roles',
      savingRolesButton: 'Saving roles…',
      rolesSavedNotice: 'Assigned roles updated.',
      rolesDisabledAccountNote:
        'This account is disabled. It cannot sign in even while roles remain listed for record keeping.',
      dangerSectionTitle: 'Disable account',
      dangerSectionActiveBody:
        'Disabling an account signs the person out everywhere right away and blocks future sign-ins. Any class they already opened continues until ended.',
      dangerSectionSelfBody:
        'You can’t disable the account you are currently signed in with. Ask another system administrator if this account needs to be disabled.',
      dangerSectionAlreadyDisabledBody:
        'This account is already disabled and cannot sign in. Re-enabling accounts is not available from this screen yet.',
      disableButton: 'Disable account…',
      disabledNotice: 'Account disabled. Active sessions have been signed out.',
      disableDialogTitlePrefix: 'Disable ',
      disableDialogTitleSuffix: '?',
      disableDialogConsequences: [
        'All active sign-ins for this account end immediately.',
        'They cannot sign in again while the account is disabled.',
        'Any running class stays open until it is ended separately.',
      ],
      disableDialogNote:
        'Re-enabling a disabled account is not available on this screen yet.',
      disableDialogCancel: 'Keep account active',
      disableDialogConfirm: 'Disable account',
      disableDialogSubmitting: 'Disabling…',
      cannotDisableSelfError:
        'You can’t disable your own account while signed in.',
      duplicateEmailError:
        'That email address is already used by another staff account. Enter a different email or clear it.',
      roleDeniedError:
        'You don’t have permission to change that role assignment.',
      genericError:
        'Couldn’t save that change right now. Check the local server and try again.',
    },
    settings: {
      title: 'Application settings',
      subtitle:
        'Defaults used when teachers create a new class. Existing open or ended classes keep the settings they started with.',
      defaultsSectionTitle: 'Defaults for new classes',
      defaultsSectionSubtitle:
        'Teachers can still change seats and joining mode on each class they create.',
      capacityLabel: 'Default seats per class',
      capacityHint:
        'Whole number from 1 to 150. ClassroomCast is planned for 50–150 students once load tests run.',
      capacityError: 'Enter a whole number from 1 to 150.',
      admissionLabel: 'Default joining mode',
      admissionManualTitle: 'Code + teacher approval',
      admissionManualHint:
        'Students enter the class code, then wait until the teacher lets them in. Recommended.',
      admissionAutoTitle: 'Code only — automatic',
      admissionAutoHint:
        'A valid class code lets students straight in while the class is open and seats are free.',
      studentRefLabel: 'Ask for a student reference on the join form',
      studentRefHint:
        'When turned on, students see an optional student ID or reference field when joining to help match expected rosters.',
      saveButton: 'Save settings',
      savingButton: 'Saving settings…',
      discardButton: 'Discard changes',
      savedNotice: 'Application settings saved.',
      unsavedNotice: 'You have unsaved changes.',
      lastUpdatedPrefix: 'Last saved',
      lastUpdatedByPrefix: 'by',
      neverUpdatedNote:
        'No changes saved yet — showing initial server defaults.',
      fixedRulesTitle: 'Fixed system rules',
      fixedRulesSubtitle:
        'Configured on the server and shown here for clarity.',
      fixedRules: [
        {
          label: 'Attendance on-time window',
          value: '15 minutes',
          note: 'First valid join request up to 15:00 after class start counts as Present.',
        },
        {
          label: 'Classes per portable kit',
          value: '1 active class',
          note: 'Only one created, open or ending class can hold a portable kit at a time.',
        },
        {
          label: 'Language & time zone',
          value: 'English · 24-hour clock',
          note: 'English is active now; Khmer translations will be added later.',
        },
      ],
      recordsNoticeTitle: 'Records & privacy',
      recordsNoticeBody:
        'ClassroomCast never records shared screens, student devices or browsing history. Audit log retention duration is still an open project decision (D13) and is managed on the server.',
      saveError:
        'Couldn’t save application settings right now. Check the local server and try again.',
    },
    audit: {
      title: 'Audit log',
      subtitle:
        'Read-only record of staff actions, class events, profile changes and network operations on this server. Times include seconds.',
      exportButton: 'Export CSV',
      searchLabel: 'Filter loaded entries',
      searchPlaceholder: 'Search by person, action, class, kit or reference',
      areaAll: 'All',
      areaAccounts: 'Accounts & settings',
      areaClasses: 'Classes & attendance',
      areaProfiles: 'Restriction profiles',
      areaNetwork: 'Network enforcement',
      loadedCountSuffix: 'loaded',
      shownCountSuffix: 'shown',
      colTime: 'Time',
      colWho: 'Who',
      colWhat: 'What',
      colWhere: 'Where',
      colResult: 'Result',
      actorSystem: 'System',
      actorService: 'Local service',
      whereSystem: 'System',
      correctionPrefix: 'Attendance correction:',
      loadMoreButton: 'Load older entries',
      loadingMoreButton: 'Loading older entries…',
      endOfLogNote: 'You’ve reached the oldest recorded entry.',
      emptyAll: 'No audit entries have been recorded yet.',
      emptyFiltered: 'No loaded entries match your search or area filter.',
      clearFiltersButton: 'Clear filters',
      immutabilityTitle: 'Read-only record',
      immutabilityBody:
        'Audit entries cannot be edited or deleted from the web interface. Retention period is pending project approval (D13). CSV export runs locally in your browser without internet.',
    },
  },
  restrictions: {
    list: {
      title: 'Restriction profiles',
      subtitle:
        'Reusable sets of website rules. Saving a profile never changes a network — a class or network administrator applies it separately.',
      newProfileButton: 'New profile',
      filterAriaLabel: 'Filter profiles by status',
      filterAll: 'All',
      filterActive: 'Active',
      filterArchived: 'Archived',
      colProfile: 'Profile',
      colDefaultMode: 'When a site isn’t listed',
      colRules: 'Rules',
      colStatus: 'Status',
      colAction: 'Action',
      modeAllowShort: 'Allow it',
      modeBlockShort: 'Block it',
      statusActive: 'Active',
      statusArchived: 'Archived',
      editButton: 'Edit',
      viewButton: 'View',
      inspectApproveButton: 'Inspect & approve',
      archiveButton: 'Archive',
      updatedPrefix: 'Updated',
      emptyTitle: 'No restriction profiles yet',
      emptyBody:
        'Create a profile to list websites to block or allow during a class. Saving a profile never changes any network until it is applied.',
      netEmptyBody:
        'No restriction profiles are assigned to your network scopes yet. System administrators create profiles and assign them to kits for network approval.',
      emptyFilteredBody: 'No profiles match this status filter.',
      showAllButton: 'Show all profiles',
      loading: 'Loading restriction profiles…',
      loadErrorTitle: 'Couldn’t load restriction profiles',
      loadErrorBody:
        'Check that the local ClassroomCast server is running, then try again.',
      forbiddenError:
        'You don’t have permission to manage restriction profiles.',
      teacherScopeNote:
        'Teachers only see active profiles approved for kits they teach on. System administrators edit rules; network administrators approve each version for a kit.',
      netSubtitle:
        'Review restriction profiles assigned to your portable kits and approve saved versions before teachers can use them in class.',
      knownLimitsTitle: 'Known limits.',
      knownLimitsBody:
        'Rules work through the kit’s DNS filter: they block websites by name. A VPN, a custom DNS setting or a direct IP address can get around them. They are not full traffic control.',
      archivedToastSuffix:
        'archived. Historical versions and class records are preserved, and active networks were not changed.',
      archiveErrorFallback:
        'Couldn’t archive this profile right now. Try again.',
    },
    editor: {
      backToProfiles: 'All profiles',
      newTitle: 'New restriction profile',
      profileNameLabel: 'Profile name',
      profileNamePlaceholder: 'e.g. Programming Lab',
      descriptionLabel: 'Description',
      descriptionPlaceholder:
        'Short note explaining when teachers should choose this profile',
      optionalTag: '(optional)',
      statusNew: 'New profile',
      statusVersionPrefix: 'Version',
      statusArchived: 'Archived',
      unsavedChanges: 'Unsaved changes',
      discardButton: 'Discard',
      saveNewButton: 'Save as version 1',
      saveNextPrefix: 'Save as version',
      savingButton: 'Saving…',
      archiveButton: 'Archive profile',
      archivedBannerTitle: 'This profile is archived.',
      archivedBannerBody:
        'Archived profiles cannot be edited or selected for new classes. All previous versions stay available for reference.',
      nameRequiredError: 'Enter a profile name — 1 to 200 characters.',
      nameTooLongError: 'Profile name must be 200 characters or fewer.',
      descriptionTooLongError: 'Description must be 1000 characters or fewer.',
      defaultModeHeading: 'When a site isn’t listed below',
      modeAllowTitle: 'Allow it',
      modeAllowHint: 'Block only what’s listed. For normal lessons.',
      modeBlockTitle: 'Block it',
      modeBlockHint: 'Allow only what’s listed. For exams.',
      blockedHeading: 'Blocked sites',
      blockedSubdomainHint: '· includes their subdomains',
      blockedInputLabel: 'Site to block',
      blockedInputPlaceholder: 'example.com',
      blockedEmpty: 'No blocked sites added yet.',
      allowedHeadingAllowMode: 'Always allow (exceptions)',
      allowedHeadingBlockMode: 'Allowed sites (everything else is blocked)',
      allowedInputLabel: 'Site to allow',
      allowedInputPlaceholder: 'docs.python.org',
      allowedEmpty: 'No allowed sites added yet.',
      addSiteButton: 'Add',
      removeSiteAriaPrefix: 'Remove',
      alwaysReachableHeading: 'Always reachable',
      notesAsideAriaLabel: 'Profile notes',
      alwaysReachableBody:
        'ClassroomCast needs local classroom addresses to keep working. They can never be blocked.',
      versionHistoryHeading: 'Version history',
      versionHistoryEmpty: 'No saved versions yet.',
      saveNeverAppliesTitle: 'Saving doesn’t apply anything.',
      saveNeverAppliesBody:
        'It creates a new immutable version. Active classes stay on the version they started with until a new class or IT applies the updated version.',
      savedToastPrefix: 'Saved as version',
      savedToastSuffix:
        '. Nothing changed on any network. A network administrator must approve this version for an assigned kit before classes can use it.',
      validationSummaryTitle:
        'Fix the highlighted website rules before saving.',
      saveErrorFallback: 'Couldn’t save this profile right now. Try again.',
      scopeGrantForbiddenError:
        'You need an active grant for every assigned network scope before saving this profile.',
      scopesHeading: 'Assigned network scopes',
      scopesHint:
        'Add at least one network scope ID (UUID) where this profile can be approved and used.',
      scopeInputLabel: 'Network scope ID',
      scopeInputPlaceholder: 'f9c19484-8bd8-4506-b97e-4709776c201f',
      addScopeButton: 'Add scope',
      removeScopeAriaPrefix: 'Remove scope',
      scopeInvalidUuidError:
        'Enter a valid network scope ID (UUID format, e.g. f9c19484-8bd8-4506-b97e-4709776c201f).',
      scopeDuplicateError: 'This network scope is already added.',
      scopesRequiredError:
        'Assign at least one network scope before saving this profile.',
      netReadOnlyBannerTitle: 'Network approval view.',
      netReadOnlyBannerBody:
        'System administrators edit profile rules. As a network administrator, you approve a specific version for kits you manage.',
      approveSectionHeading: 'Approve a version for your kit',
      approveSectionBody:
        'Approving makes that version selectable by teachers on the chosen kit. It never changes live network rules by itself.',
      approveVersionLabel: 'Profile version',
      approveScopeLabel: 'Network scope ID',
      approveButton: 'Approve version',
      approvingButton: 'Approving…',
      approvedToastPrefix: 'Approved version',
      approvedToastSuffix:
        'for this network scope. Teachers on that kit can now select this profile.',
      approveNotFoundError:
        'Could not approve that version for this scope. Check that the profile is active, assigned to this scope, and that you hold an active grant for it.',
      approveErrorFallback:
        'Couldn’t approve this version right now. Try again.',
      notFoundTitle: 'Profile not found',
      notFoundBody:
        'This restriction profile could not be found. It may not exist on this server.',
      alreadyArchivedError:
        'This profile was already archived and can no longer be edited.',
      ruleErrors: {
        blank: 'Enter a website name first, like example.com.',
        invalidSyntax:
          'Enter a plain website name like example.com — no https://, spaces, paths, wildcards, or IP addresses.',
        invalidDots:
          'Check the dots in this website name — remove leading, trailing, or double dots.',
        invalidTld:
          'Include a valid ending like .com, .org, or .edu (for example, example.com).',
        tooLong: 'Website name must be 253 characters or fewer.',
        protectedLocal:
          'Must stay reachable for ClassroomCast and the local classroom network — it cannot be blocked.',
        protectedLocalAllow:
          'Already stays reachable on the local classroom network and does not need an exception rule.',
        duplicateSameList: 'Already in this list.',
        conflictExact:
          'This site is in the other list — remove it there first.',
        conflictBlockedSubdomainOfAllowed:
          'Conflicts with a broader allowed site — remove the allowed parent site or do not block its subdomain.',
        conflictAllowedParentOfBlocked:
          'Conflicts with a blocked subdomain — remove the blocked subdomain first.',
      },
    },
    archiveDialog: {
      titlePrefix: 'Archive ',
      titleSuffix: '?',
      body: 'New classes won’t be able to select this profile. Existing versions, past classes, and audit records are kept, and active networks are not changed.',
      keepActiveButton: 'Keep active',
      confirmArchiveButton: 'Archive profile',
      archivingButton: 'Archiving…',
    },
    selector: {
      viewAllLink: 'See all restriction profiles',
      modeAllowBadge: 'Allows unlisted sites',
      modeBlockBadge: 'Blocks unlisted sites',
      blockedCountSuffix: 'blocked',
      allowedCountSuffix: 'allowed',
      saveBeforeApplyNote:
        'Choosing a profile here never changes the network immediately — restrictions only take effect once applied and verified.',
    },
    teacherPage: {
      eyebrowFallback: 'Classroom network',
      title: 'Website restrictions',
      subtitle:
        'See what is blocked in your class and whether restrictions or network restore have been checked. System administrators edit rules; teachers choose a profile for each class.',
      classPickerLabel: 'Class to inspect',
      noClassesTitle: 'No classes yet',
      noClassesBody:
        'Create a class first to see its website restriction status and restore progress here.',
      createClassButton: 'Create a class',
      profilesSectionTitle: 'Profiles available for your classes',
      profilesReadOnlyNote:
        'Read-only — select a profile when you create or edit a class.',
      profilesEmpty:
        'No active restriction profiles are set up on this server yet.',
      inUseChip: 'Selected for this class',
      modeAllowSentence: 'Everything is allowed except what’s listed below.',
      modeBlockSentence: 'Everything is blocked except the sites below.',
      blockedLabel: 'Blocked sites:',
      allowedLabel: 'Always allowed:',
      noSpecificDomains: 'No individual websites listed in this version.',
      changeRequestTitle: 'Need a site allowed or blocked?',
      changeRequestBody:
        'Ask your system administrator to update the restriction profile. Updated rules create a new version for future classes without changing a running class.',
      limitsTitle: 'Limits.',
      limitsBody:
        'Rules block websites by name through the kit’s DNS filter. A VPN, a custom DNS setting or a direct IP address can get around them — they help keep a lesson focused; they are not full traffic control.',
    },
    statusPanel: {
      headingPrefix: 'Now ·',
      refreshButton: 'Refresh status',
      refreshingButton: 'Refreshing…',
      applyButton: 'Apply restrictions',
      applyingButton: 'Applying…',
      retryCheckButton: 'Retry check',
      retryingCheckButton: 'Checking…',
      restoreButton: 'Restore network',
      retryRestoreButton: 'Retry restore',
      restoringButton: 'Restoring…',
      safeRetryHint: 'Retrying is safe and never applies rules twice.',
      operatorActionNote:
        'Only a system or network administrator with access to this kit can apply or reconcile network rules directly.',
      loadingStatus: 'Checking network restriction status…',
      statusUnavailable:
        'Couldn’t reach the network status endpoint right now. Check the local server and try again — ClassroomCast never assumes restrictions or restore succeeded without checking.',
      scopeForbidden:
        'You don’t have access to inspect network restrictions on this kit.',
      classAndSharingSeparateNote:
        'Your class and screen sharing continue separately from network checks.',
      desiredSummaryPrefix: 'Selected profile:',
      desiredNotAppliedNote:
        'A restriction profile is selected for this class, but it has not been applied and verified on the network filter yet.',
      noProfileNote:
        'No website restrictions are active on this kit right now.',
      applyingNote:
        'Applying website restrictions to the classroom network filter and checking that they work…',
      verifiedNotePrefix: 'Active and checked on',
      degradedTitle: 'Restriction check failed — treat network as unrestricted',
      degradedBody:
        'One or more checks did not pass after applying restrictions. Your class and screen sharing still work, but blocked websites may open until the check passes again.',
      failedTitle: 'Could not verify website restrictions',
      failedBody:
        'ClassroomCast could not confirm the requested website rules on the network filter. Your class and screen sharing are unaffected, but restrictions are not verified.',
      restoringNote:
        'Putting the classroom network back to how it was before class and verifying the saved rules…',
      restoredNote:
        'Previous network rules are restored and verified on this kit.',
      unresolvedApplyTitle: 'Restriction check unresolved',
      unresolvedApplyBody:
        'ClassroomCast could not confirm whether website restrictions are active on this kit. Your class and screen sharing are unaffected, but treat the network as unverified until resolved or IT checks the kit.',
      unresolvedRestoreTitle: 'Network restore has not been confirmed yet',
      unresolvedRestoreBody:
        'Your class can stay closed, and ClassroomCast keeps retrying restore automatically. Until restore is verified, this kit should not start a new class with restrictions.',
      filterHealthLabel: 'Network filter',
      filterHealthUp: 'Reachable',
      filterHealthDegraded: 'Needs attention',
      filterHealthDown: 'Unreachable',
      filterHealthWarning:
        'The classroom network filter did not answer the health check. Restrictions cannot be verified or restored until the filter is reachable again.',
      checkReadBackLabel: 'Rules read back',
      checkReadBackMatch: 'Match',
      checkReadBackMismatch: 'Mismatch',
      checkBlockedLabel: 'Blocked site check',
      checkAllowedLabel: 'Allowed site check',
      checkRestoreBaselineLabel: 'Saved network rules',
      checkRestoreBaselineMatched: 'Matched',
      checkRestoreBaselineUnconfirmed: 'Not confirmed',
      checkNotRun: 'Not checked',
      probeBlocked: 'Blocked',
      probeAllowed: 'Allowed',
      probeOpenedUnexpectedly: 'Opened',
      probeBlockedUnexpectedly: 'Blocked',
      probeError: 'Check error',
      checkedAtPrefix: 'Last checked',
      actionFailedFallback:
        'That network action did not complete. Check the local server and network filter, then try again.',
      operationRefPrefix: 'Ref',
      liveCardLink: 'View restriction status',
      liveCardDegradedWarning:
        'Restrictions check failed — open restriction status to retry. Your class and screen sharing continue.',
      liveCardUnresolvedWarning:
        'Network state is unresolved — open restriction status to retry or contact IT.',
      closureNotNeededNote:
        'No temporary website restrictions were applied for this class, so no network restore was needed.',
      closureUnknownNote:
        'Could not verify whether temporary network rules were restored on this kit. Use Retry restore or open Website restrictions — never assume restore was not needed.',
      closureRestoringNote:
        'Restoring the previous network rules saved before class and verifying them…',
      closureRestoredVerifiedNote:
        'Prior network rules were restored and verified against the saved pre-class baseline.',
      closureRestoreFailedNote:
        'Network restore has not been confirmed yet. ClassroomCast keeps retrying and IT can inspect this kit. Your class remains closed.',
      openRestrictionsButton: 'Open website restrictions',
    },
    netApply: {
      title: 'Apply and verify',
      subtitle:
        'Apply an approved restriction profile to a classroom network scope, verify it against the DNS filter, or restore the saved baseline rules.',
      stepsAriaLabel: 'Apply and verify steps',
      step1: '1 · Choose',
      step2: '2 · Apply and verify',
      step3: '3 · Result',
      scopeSectionTitle: 'Inspect a network scope',
      scopeSectionHint:
        'Enter the network scope ID to load filter health, the pending or running class on that scope, and its approved profiles.',
      loadScopeButton: 'Load scope status',
      loadingScopeButton: 'Loading…',
      scopeNotFoundError:
        'That network scope ID was not found on this server. Check the UUID and try again.',
      applyFormTitle: 'Choose class, profile, and expiry',
      applyFormHint:
        'Enter the class ID waiting on this scope and choose an approved profile. Current filter rules are saved first so they can be restored.',
      detectedDesiredPrefix: 'Detected class on this scope using',
      classroomIdLabel: 'Class session ID',
      classroomIdPlaceholder: 'Paste the class UUID from the class URL',
      classroomIdHint:
        'Filled automatically when a class with a restriction profile is already waiting on this scope.',
      invalidClassroomIdError:
        'Enter a valid class session ID (UUID) before applying restrictions.',
      profileLabel: 'Restriction profile',
      profileHint:
        'Approve the profile version for this scope first under Restriction profiles before applying.',
      noProfilesOption: 'No active profiles assigned to this scope',
      profileRequiredError: 'Choose an active restriction profile first.',
      durationLabel: 'Automatic restore',
      duration90: 'After 90 minutes — put back automatically',
      duration120: 'After 120 minutes — put back automatically',
      durationToday17: 'At 17:00 today — put back automatically',
      applyButton: 'Save current rules and apply',
      runCheckButton: 'Run check',
      retryApplyButton: 'Retry apply',
      appliedVerifiedNotice:
        'Restrictions were applied and verified on this scope. The teacher can now start the class.',
      applyNotVerifiedWarning:
        'The apply operation finished without full verification. Check the verification results above or restore the baseline rules.',
      reconcileDoneNotice: 'Verification check completed.',
      restoredVerifiedNotice:
        'Baseline network rules were restored and verified on this scope.',
      restoreNotConfirmedWarning:
        'Baseline restore was not confirmed yet. Retry restore safely or open Diagnostics and recovery.',
    },
    netDashboard: {
      eyebrow: 'Network administration · NET',
      title: 'Network dashboard',
      subtitle:
        'Live status read back from the classroom network filter and verified checks for the kits you manage.',
      runChecksButton: 'Run checks now',
      checkingButton: 'Checking kits…',
      applyProfileButton: 'Apply a profile',
      filterCardLabel: 'Network filter health',
      filterProtectionOn: 'DNS protection on',
      filterProtectionOff: 'DNS protection off',
      recoveryChip: 'Recovery required',
      recoveryPrefix: 'Attention needed on',
      recoverySuffix:
        '— verify or restore the saved baseline rules before starting a restricted class on this kit.',
      openApplyButton: 'Open apply & recovery',
      kitsSectionTitle: 'Monitored network scopes',
      kitsSectionHint:
        'Scopes appear automatically after you inspect them or once activity is recorded. You can also load a scope ID below.',
      addScopeLabel: 'Inspect a network scope ID',
      addScopePlaceholder: 'Paste a network scope UUID',
      addScopeButton: 'Check scope',
      invalidScopeError: 'Enter a valid network scope UUID to check.',
      scopeNotFoundError:
        'That network scope ID was not found or is outside your assigned scopes.',
      colKit: 'Kit',
      colRunning: 'Running now',
      colChecked: 'Last checked',
      colStatus: 'Status',
      colAction: 'Action',
      runningBaseline: 'Baseline (no ClassroomCast rules)',
      runningUnknownPrefix: 'Unknown —',
      runningUnknownSuffix: 'may still be active',
      notCheckedYet: 'Not checked',
      manageButton: 'Manage',
      emptyScopes:
        'No network scopes loaded yet. Enter a scope UUID above or open Apply and verify to inspect a kit.',
      verifiedCardTitle: 'What “verified” means',
      verifiedSteps: [
        'The network filter reports back the exact rules that were sent.',
        'DNS checks confirm a blocked domain is blocked and an approved exception stays reachable.',
        'ClassroomCast local joining and media paths stay reachable.',
      ],
      verifiedFootnote:
        'Anything less is shown as check failed or unresolved — never assumed to have worked.',
      recentOpsTitle: 'Recent operations',
      recentOpsEmpty: 'No recent network operations recorded for your scopes.',
      recentOpsFootnote:
        'Only actions and verification results are logged — never which websites students visit.',
    },
  },
} as const;
