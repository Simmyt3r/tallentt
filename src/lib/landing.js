// Authenticated visitors land on Unified Home, while Showroom, Bentofield,
// and Hits & Vibes remain independent interfaces accessed via Explore.
export const HOME_PATH = '/home'
export function decideLanding() {
  return HOME_PATH
}
