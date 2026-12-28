// Synthetic reference fixture: the core's REST calls (Token, Logout) — no document, no operation class.
export class AuthClient {
  signIn(): void { this.post('Token', '/connect/token', ''); }
  signOut(): void { this.post('Logout', '/revoke/token', ''); }
  private post(name: string, path: string, body: string): void { void name; void path; void body; }
}
