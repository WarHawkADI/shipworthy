/** Pure helpers shared with the backend engine (no I/O, safe to bundle in the browser). */
export { STATUS_LABEL } from '../../../../src/core/delta';
export { EVIDENCE_LABELS } from '../../../../src/core/findings';
export { DEFAULT_POLICY, OPTIONAL_EVIDENCE_CATEGORIES } from '../../../../src/core/policy';
export { computePathToGo, projectionInput, projectOutcome, type PathToGo } from '../../../../src/core/what-if';
export { attributeIssueRisk } from '../../../../src/core/issue-risk';
export { toReadinessBrief } from '../../../../src/core/brief';
export { verifyAuditTrail } from '../../../../src/core/transparency';
