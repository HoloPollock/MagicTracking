import type { SignInError } from '../../shared/contracts/access'

/**
 * Better Auth's OAuth error code → the app's closed set. With account linking disabled, a
 * verified email that already belongs to the other provider fails as `account_not_linked`.
 */
export function toSignInError(raw: string | null): SignInError {
  return raw === 'account_not_linked' ? 'provider_conflict' : 'sign_in_failed'
}
