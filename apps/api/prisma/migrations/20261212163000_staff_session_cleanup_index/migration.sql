CREATE INDEX "auth_session_cleanup_idx"
  ON "auth_sessions"("expires_at", "revoked_at");
