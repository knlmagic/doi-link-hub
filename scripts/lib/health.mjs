export function classifyStatus(status) {
  if (status >= 200 && status <= 299) return 'ok';
  if (status >= 300 && status <= 399) return 'redirect';
  if (status === 401 || status === 403) return 'protected';
  if (status >= 400) return 'broken';
  return 'unreachable';
}

export function isHealthy(status) {
  return classifyStatus(status) === 'ok' || classifyStatus(status) === 'redirect';
}
