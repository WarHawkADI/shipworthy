import { DEMO_PATCHES } from '../integrations/demo/dataset';

export interface DemoPatchInfo {
  id: string;
  releaseId: string;
  label: string;
  description: string;
}

export function demoPatchCatalog(): DemoPatchInfo[] {
  return DEMO_PATCHES.map(({ id, releaseId, label, description }) => ({ id, releaseId, label, description }));
}
