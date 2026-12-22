export const HOURS_PER_MONTH = 730;

export interface DbInstance {
  id: string;
  region: string;
  engine: string;
  engineVersion: string;
  instanceClass: string;
  multiAz: boolean;
  /** AWS status, such as "available" or "stopped". */
  status: string;
  /** Stays the same when the instance is renamed. */
  resourceId: string;
  /** Aurora or Multi-AZ DB cluster member. */
  inCluster: boolean;
  extendedSupportDisabled: boolean;
  hasReplication: boolean;
  tags: Record<string, string>;
}

/**
 * Statuses with no compute charge:
 * https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/accessing-monitoring.html
 */
const NOT_RUNNING = new Set([
  "creating",
  "delete-precheck",
  "deleting",
  "failed",
  "inaccessible-encryption-credentials",
  "inaccessible-encryption-credentials-recoverable",
  "incompatible-create",
  "incompatible-network",
  "incompatible-restore",
  "insufficient-capacity",
  "starting",
  "stopped",
  "stopping",
  "upgrade-failed",
]);

export function isRunning(db: DbInstance): boolean {
  return !NOT_RUNNING.has(db.status);
}

export interface DbSnapshot {
  id: string;
  region: string;
  sourceInstanceId: string;
  sourceResourceId: string;
  copiedFromRegion: string | null;
  allocatedGb: number;
}

export interface UnassociatedAddress {
  id: string;
  region: string;
}

export interface UnattachedVolume {
  id: string;
  region: string;
  type: string;
  sizeGb: number;
}

export interface ScanIssue {
  region: string;
  action: string;
  message: string;
}

export interface ScanResult {
  regions: string[];
  instances: DbInstance[];
  snapshots: DbSnapshot[];
  addresses: UnassociatedAddress[];
  volumes: UnattachedVolume[];
  issues: ScanIssue[];
}
