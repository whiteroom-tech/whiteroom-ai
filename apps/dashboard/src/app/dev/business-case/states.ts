export const BUSINESS_CASE_STATES = ['plan', 'new', 'list', 'empty', 'import', 'import-nothing', 'import-signed-out', 'sandbox'] as const;
export type BusinessCaseState = (typeof BUSINESS_CASE_STATES)[number];
