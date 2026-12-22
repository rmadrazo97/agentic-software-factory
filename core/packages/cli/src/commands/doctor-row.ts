// `factory doctor`'s row and options, shared by its checks (`doctor.ts`, `remote-mcp.ts`).

export type DoctorStatus = 'ok' | 'warn' | 'problem' | 'unknown' | 'look';

export interface DoctorRow {
  check: string;
  status: DoctorStatus;
  detail: string;
}

export interface DoctorOptions {
  /** Skip the requests to GitHub. */
  offline?: boolean;
  json?: boolean;
}
