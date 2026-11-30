/** Labels are interpolated into CQL, so only a safe character set is accepted. */
export const RUNBOOK_LABEL_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/i;
