// Departments (department managers MVP spec Rev 1.1): behind
// WR_ORG_DEPARTMENTS. Its own module so the membership read can ask without
// loading the department actions. Read on the server only.
export function orgDepartmentsOn(): boolean {
  return process.env.WR_ORG_DEPARTMENTS === 'on';
}
