/**
 * Where the service is, as the browser asks for it. `/api` on the app's own
 * origin unless the build was told otherwise: see `vite.config.ts` for what
 * answers there while developing, and the README for what has to once it is
 * deployed.
 *
 * In a file of its own because two things need it that must not need each
 * other: the app, to hand each page, and the session, to ask the service who
 * is looking.
 */
export const API_URL: string = import.meta.env["VITE_API_URL"] ?? "/api";
