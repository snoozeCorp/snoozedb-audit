export const HOURS_PER_MONTH = 730;

export interface DbInstance {
  id: string;
  region: string;
  engine: string;
  engineVersion: string;
  instanceClass: string;
  multiAz: boolean;
  stopped: boolean;
  /** Aurora or Multi-AZ DB cluster member. */
  inCluster: boolean;
  extendedSupportDisabled: boolean;
  hasReplication: boolean;
  tags: Record<string, string>;
}

export interface DbSnapshot {
  id: string;
  region: string;
  sourceInstanceId: string;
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
