/** PREVIEW ONLY: minimal stand-in for @forge/api so shared modules can be bundled for the browser preview. */
export function route(strings: TemplateStringsArray, ...values: unknown[]): { value: string } {
  let out = '';
  strings.forEach((s, i) => {
    out += s + (i < values.length ? encodeURIComponent(String(values[i])) : '');
  });
  return { value: out };
}

const unavailable = (): never => {
  throw new Error('Live Atlassian APIs are not available in the local preview.');
};

export const asUser = unavailable;
export const asApp = unavailable;
export const getAppContext = unavailable;
export const __getRuntime = unavailable;
export default { asUser, asApp };
