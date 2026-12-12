type FlowStatus = 'passed' | 'skipped' | 'missing' | 'failed';
export interface FlowReport {
  status: 'passed' | 'awaiting';
  reason: string;
  stage?: string;
  at?: string;
  fingerprint?: string;
  count?: number;
  flows?: { id: string; entry: string; expected: string; name: string; file: string; status: FlowStatus }[];
}
export function needsUserFlows(type: string, stage: string): boolean;
export function flowReportFile(root: string, type: string): string;
export function currentUserFlows(root: string, type: string, stage?: string): FlowReport;
export function verifyUserFlows(root: string, type: string, stage: string, options?: { minTests?: number }): FlowReport;
