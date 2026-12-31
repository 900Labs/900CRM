// The static adapter writes the client-only index.html used by every desktop
// hash route. Prerendering the root would generate a second copy at that path.
export const ssr = false;
