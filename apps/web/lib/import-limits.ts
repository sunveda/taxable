// Matches the API limit (apps/api/src/app.ts): hosting platforms cap request bodies near 4.5 MB.
export const MAX_BYTES = 4 * 1024 * 1024;
export const ACCOUNT = /^[A-Za-z0-9._-]{1,64}$/;
