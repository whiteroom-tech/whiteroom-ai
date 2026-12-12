// Shared by the server snapshot read and the client tabs, so it has no server-only imports.
export const ORG_WINDOWS = [1, 7, 30] as const;
export type OrgWindow = (typeof ORG_WINDOWS)[number];
